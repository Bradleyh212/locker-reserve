#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/queue.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <cJSON.h>
#include <time.h>
#include <esp_system.h>
#include <esp_timer.h>
#include <esp_sntp.h>
#include <sys/time.h>
#include "../include/device_diagnostics.h"
#include "../include/locker.h"
#include "../include/device_protocol.h"
#include "../include/door_heartbeat.h"
#include "../include/live_poll.h"
#include "../include/observation_clock.h"
#include "../include/firmware_app.h"

#if __has_include("../include/config.local.h")
#include "../include/config.local.h"
#else
#include "../include/config.example.h"
#endif

#if SUPERVISED_USB_BENCH || STAGING_USB_ACTUATION_TEST || OTA_DASHBOARD_PROFILE
#include "../include/bench_pulse.h"
#include "../include/bench_gpio_output.h"
#include <driver/gpio.h>
static_assert(!OTA_ENABLED || OTA_DASHBOARD_PROFILE, "Only dashboard OTA uses the timed output driver");
#endif
#include "../include/version.h"
#include "../include/ota_update.h"
#if OTA_ENABLED
#include "../include/ota_identity.h"
#if OTA_DASHBOARD_PROFILE
static_assert(ACTUATION_ENABLED && MAX_PULSE_MS == 5000, "Dashboard OTA uses the tested pulse ceiling");
#else
static_assert(!ACTUATION_ENABLED && MAX_PULSE_MS == 0, "Standard OTA is non-actuating");
#endif
#endif

// Keep the existing Mac journal by default. Cloud builds use an identity-scoped
// namespace, so a pending Mac result is never submitted to a different database.
#ifndef COMMAND_JOURNAL_NAMESPACE
#define COMMAND_JOURNAL_NAMESPACE "locker-api"
#endif
#if !OTA_ENABLED
static_assert(sizeof(COMMAND_JOURNAL_NAMESPACE) > 1 && sizeof(COMMAND_JOURNAL_NAMESPACE) <= 16,
              "ESP32 NVS namespace must contain 1 to 15 characters");
#endif

#if DEVICE_WSS_ENABLED
#include "../include/device_live.h"
#endif

namespace locker::firmware {
constexpr int OUTPUT_PIN = 26;
constexpr int DOOR_PIN = 27;

static_assert(
  MAX_PULSE_MS >= 0 && MAX_PULSE_MS <= locker::HARD_MAX_PULSE_MS,
  "Absolute software ceiling is 5000ms; not a hardware rating"
);

static_assert(
  !ACTUATION_ENABLED || MAX_PULSE_MS > 0,
  "Set a validated maximum before enabling"
);

#if SUPERVISED_USB_BENCH || STAGING_USB_ACTUATION_TEST || OTA_DASHBOARD_PROFILE
locker::bench::GpioOutput output;
#else
class GpioOutput : public locker::LockOutput {
public:
  void setActive(bool active) override {
    digitalWrite(OUTPUT_PIN, active ? HIGH : LOW);
  }
};
GpioOutput output;
#endif
locker::Locker* actuator = nullptr;

Preferences prefs;
locker::DeviceDiagnostics diagnostics;
char bootId[33] = {};
const char* resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_EXT: return "EXT";
    case ESP_RST_SW: return "SW";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT: return "WDT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_SDIO: return "SDIO";
    default: return "UNKNOWN";
  }
}

bool storageReady = false;

String consumedId;
String outcome;
String outcomeReason;

int64_t watermark = 0;

bool pendingReport = false;
bool reportBlocked = false;
uint32_t reportLastAttempt = 0;
uint32_t reportRetryDelay = 0;

locker::DoorSensor sensor;
// Best-effort diagnostic history only. Reports and authorization always use
// the latest live sample, never this queue.
QueueHandle_t reedTransitions = nullptr;
portMUX_TYPE sensorMux = portMUX_INITIALIZER_UNLOCKED;
locker::DoorHeartbeat doorHeartbeat;
uint32_t lastPoll = 0;
uint32_t lastReconnect = 0;


// --------------------------------------------------
// JSON helpers
// --------------------------------------------------

String stringField(cJSON* obj, const char* name) {
  cJSON* v = cJSON_GetObjectItemCaseSensitive(obj, name);

  return cJSON_IsString(v) && v->valuestring
    ? String(v->valuestring)
    : String();
}

String jsonString(cJSON* obj) {
  char* s = cJSON_PrintUnformatted(obj);

  String result = s ? String(s) : String();

  if (s) {
    cJSON_free(s);
  }

  cJSON_Delete(obj);

  return result;
}


// --------------------------------------------------
// Persistent command journal
// --------------------------------------------------

bool saveJournal() {
  cJSON* j = cJSON_CreateObject();

  cJSON_AddStringToObject(j, "id", consumedId.c_str());
  cJSON_AddNumberToObject(j, "watermark", (double)watermark);
  cJSON_AddStringToObject(j, "result", outcome.c_str());
  cJSON_AddStringToObject(j, "reason", outcomeReason.c_str());
  cJSON_AddBoolToObject(j, "pending", pendingReport);
  cJSON_AddBoolToObject(j, "reportBlocked", reportBlocked);

  String record = jsonString(j);

  return storageReady &&
        record.length() &&
        prefs.putString("journal", record) == record.length();
}


// --------------------------------------------------
// Reed sensor
// --------------------------------------------------

// Only GPIO and a small value object are accessed under the spinlock. TLS,
// Serial, NVS and the actuator stay on the Arduino loop task.
void sampleDoorTask(void*) {
#if DEVICE_WSS_ENABLED
  locker::DoorState published = locker::DoorState::Unknown;
#endif
  for (;;) {
    portENTER_CRITICAL(&sensorMux);
    const auto previous = sensor.sequence();
    const auto now = millis();
    sensor.sample(digitalRead(DOOR_PIN) == LOW, now);
    const auto current = sensor;
    portEXIT_CRITICAL(&sensorMux);
#if DEVICE_WSS_ENABLED
    const auto observed = current.observation(now);
    if (observed != published) {
      published = observed;
      locker::live::changed(current);
    }
#endif
    if (reedTransitions && current.sequence() != previous)
      xQueueSend(reedTransitions, &current, 0);
    vTaskDelay(pdMS_TO_TICKS(10) ? pdMS_TO_TICKS(10) : 1);
  }
}

locker::DoorSensor doorSnapshot() {
  portENTER_CRITICAL(&sensorMux);
  const auto snapshot = sensor;
  portEXIT_CRITICAL(&sensorMux);
  return snapshot;
}

bool doorAllowsPulse() {
  portENTER_CRITICAL(&sensorMux);
  const auto now = millis();
  // Include the current pin level even if a transition happened since the
  // sampler last ran. A CLOSED pin alone cannot refresh a stalled sampler.
  const bool allowed = digitalRead(DOOR_PIN) == LOW && sensor.canUnlock(now);
  portEXIT_CRITICAL(&sensorMux);
  return allowed;
}

const char* doorState(locker::DoorState state) {
  switch (state) {
    case locker::DoorState::Closed: return "CLOSED";
    case locker::DoorState::Open: return "OPEN";
    default: return "UNKNOWN";
  }
}

// --------------------------------------------------
// Timestamp parser
// --------------------------------------------------

// Commands use canonical UTC ISO timestamps,
// with milliseconds from the NestJS API.

int64_t timestamp(const String& s) {
  return locker::protocol::timestamp(s.c_str());
}


// --------------------------------------------------
// HTTPS request
// --------------------------------------------------

// HTTPClient in core 3.3.12 calls the timed hostname overload. Keep its
// normal certificate and hostname validation while timing DNS + TCP + TLS.
class TimedSecureClient : public WiFiClientSecure {
 public:
  uint32_t connectMs = 0;
  int connect(const char* host, uint16_t port, int32_t timeout) override {
    const uint32_t start = millis();
    const int result = WiFiClientSecure::connect(host, port, timeout);
    connectMs += millis() - start;
    return result;
  }
};

int request(
  const String& path,
  const String& body,
  String& response
) {
  response = "";

  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("HTTP skipped: WiFi not connected");
    return diagnostics.observeHttp(-1);
  }

  if (time(nullptr) < 1767225600) {
    Serial.println("HTTP skipped: system time not synchronized");
    return diagnostics.observeHttp(-1);
  }

  TimedSecureClient client;

  client.setCACert(API_CA_PEM);
  client.setHandshakeTimeout(5);

  HTTPClient http;

  http.setConnectTimeout(2000);
  http.setTimeout(2000);

  String url = String(API_BASE_URL) + path;

  if (!String(API_BASE_URL).startsWith("https://")) {
    Serial.println("HTTP error: API_BASE_URL is not HTTPS");
    return diagnostics.observeHttp(-1);
  }

  const char* operation = path == "/v1/device/heartbeat" ? "heartbeat" :
    path == "/v1/device/commands/next" ? "poll" :
    path == "/v1/device/firmware/next" ? "ota-manifest" :
    path.startsWith("/v1/device/firmware/updates/") ?
      (path.endsWith("/progress") ? "ota-progress" : "ota-result") : "command-result";
  const uint32_t started = millis();

  if (!http.begin(client, url)) {
    Serial.println("HTTP begin() failed");
    return diagnostics.observeHttp(-1);
  }

  http.addHeader(
    "Authorization",
    String("Bearer ") + DEVICE_TOKEN
  );

  http.addHeader(
    "Content-Type",
    "application/json"
  );

  int code;

  if (body.length()) {
    code = http.POST(body);
  } else {
    code = http.GET();
  }

  const uint32_t headersAt = millis();
  if (
    code == 200 &&
    http.getSize() >= 0 &&
    http.getSize() <= 2048
  ) {
    response = http.getString();
  }

  const uint32_t bodyAt = millis();
#if DEVICE_WSS_ENABLED
  if (locker::live::connected.load()) {
    Serial.printf("Concurrent TLS heap_low_bytes=%u largest_free_bytes=%u loop_stack_low_bytes=%u wss_stack_low_bytes=%u\n",
      ESP.getMinFreeHeap(), ESP.getMaxAllocHeap(), unsigned(uxTaskGetStackHighWaterMark(nullptr)),
      locker::live::workerStackFree.load());
  }
#endif
  http.end();
  Serial.printf("HTTP %s status=%d duration_ms=%lu connect_ms=%lu headers_after_connect_ms=%lu body_ms=%lu\n",
    operation, code, (unsigned long)(millis() - started), (unsigned long)client.connectMs,
    (unsigned long)(headersAt - started - client.connectMs), (unsigned long)(bodyAt - headersAt));

  return diagnostics.observeHttp(code);
}


// --------------------------------------------------
// Heartbeat
// --------------------------------------------------

void heartbeat(const locker::DoorSensor& snapshot) {
  timeval sampledTime{};
  gettimeofday(&sampledTime, nullptr);
  const uint32_t started = millis();
  const auto observed = snapshot.observation(started);
  const char* reportedDoor = doorState(observed);
  const int64_t utcNow = int64_t(sampledTime.tv_sec) * 1000 + sampledTime.tv_usec / 1000;
  const auto observedAtMs = locker::observationUtc(utcNow, started,
    observed == locker::DoorState::Unknown ? started : snapshot.confirmedAt());
  Serial.printf("Reed seq=%lu state=%s raw_edge_ms=%lu stable_ms=%lu sample_ms=%lu scheduled_ms=%lu\n",
    (unsigned long)snapshot.sequence(), reportedDoor, (unsigned long)snapshot.edgeAt(),
    (unsigned long)snapshot.stableAt(), (unsigned long)snapshot.sampledAt(), (unsigned long)started);
  cJSON* b = cJSON_CreateObject();
  cJSON_AddNumberToObject(b, "observedAtMs", observedAtMs);
#if OTA_ENABLED
  const String validatingUpdate = locker::firmware::otaValidatingUpdate();
  if (validatingUpdate.length()) cJSON_AddStringToObject(b, "otaValidatingUpdate", validatingUpdate.c_str());
#endif
  cJSON_AddNumberToObject(b, "heartbeatAtMs", utcNow);
  cJSON_AddNumberToObject(b, "outputObservedAtMs", utcNow);

  cJSON_AddStringToObject(
    b,
    "doorState",
    reportedDoor
  );

  cJSON_AddStringToObject(
    b,
    "outputState",
    actuator->outputState() == locker::OutputState::Active ? "ACTIVE" : "INACTIVE"
  );

  cJSON_AddStringToObject(
    b,
    "firmwareVersion",
    #if OTA_ENABLED
    FIRMWARE_VERSION
#elif STAGING_USB_ACTUATION_TEST
    "locker-staging-usb-test-2"
#elif SUPERVISED_USB_BENCH
    "locker-usb-bench-1"
#else
    "locker-firmware-0.2"
#endif
  );

  cJSON_AddBoolToObject(
    b,
    "actuationEnabled",
    ACTUATION_ENABLED && storageReady && !reportBlocked && !otaHealthGateOpen()
  );

  cJSON_AddNumberToObject(
    b,
    "maxPulseMs",
    otaHealthGateOpen() ? 0 : MAX_PULSE_MS
  );

  cJSON* health = cJSON_AddObjectToObject(b, "diagnostics");
  cJSON_AddStringToObject(health, "bootId", bootId);
  cJSON_AddNumberToObject(health, "uptimeMs", static_cast<double>(esp_timer_get_time() / 1000));
  cJSON_AddStringToObject(health, "resetReason", resetReason());
  cJSON_AddNumberToObject(health, "wifiDisconnects", diagnostics.wifiDisconnects);
  cJSON_AddNumberToObject(health, "communicationFailures", diagnostics.communicationFailures);

  String response;

  int code = request(
    "/v1/device/heartbeat",
    jsonString(b),
    response
  );

  cJSON* ack = code == 200 ? cJSON_Parse(response.c_str()) : nullptr;
  diagnostics.acknowledgeHeartbeat(code,
    ack && cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(ack, "accepted")),
    ack && cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(ack, "ignored")));
  cJSON_Delete(ack);
#if DEVICE_WSS_ENABLED
  Serial.printf("WSS samples sent=%u accepted=%u rejected=%u server_coalesced=%u local_queue_full=%u\n",
    locker::live::sent.load(), locker::live::accepted.load(), locker::live::rejected.load(),
    locker::live::serverCoalesced.load(), locker::live::queueFull.load());
  Serial.printf("WSS output received=%u applied=%u historical=%u duplicate=%u rejected=%u dropped=%u\n",
    locker::live::outputReceived.load(), locker::live::outputApplied.load(), locker::live::outputHistorical.load(),
    locker::live::outputDuplicates.load(), locker::live::outputRejected.load(), locker::live::outputLost.load());
#endif
  doorHeartbeat.attempted(started, observed, diagnostics.heartbeatAccepted);
  Serial.printf("Reed seq=%lu response_ms=%lu accepted=%d\n", (unsigned long)snapshot.sequence(),
    (unsigned long)millis(), diagnostics.heartbeatAccepted);

}


// --------------------------------------------------
// Command result reporting
// --------------------------------------------------

void report() {
  // Never send an outcome that failed to reach durable storage.
  if (!storageReady || reportBlocked ||
      millis() - reportLastAttempt < reportRetryDelay) return;
  reportLastAttempt = millis();
  cJSON* b = cJSON_CreateObject();
  cJSON_AddStringToObject(b, "result", outcome.c_str());
  cJSON_AddStringToObject(b, "reason", outcomeReason.c_str());
  String response;
  const int status = request("/v1/device/commands/" + consumedId + "/result", jsonString(b), response);
  if (status == 200) {
    // Require the API's explicit acknowledgment before clearing the journal.
    cJSON* ack = cJSON_Parse(response.c_str());
    const bool accepted = ack && cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(ack, "accepted"));
    cJSON_Delete(ack);
    if (accepted) {
      pendingReport = false;
      reportRetryDelay = 0;
      if (!saveJournal()) { pendingReport = true; storageReady = false; }
      return;
    }
  }
  Serial.printf("Command result HTTP %d; journal retained\n", status);
  if (locker::protocol::terminalReportStatus(status)) {
    reportBlocked = true;
    if (!saveJournal()) storageReady = false;
    Serial.println("RESULT REPORT BLOCKED: operator reconciliation required; no further commands");
  } else {
    reportRetryDelay = reportRetryDelay ? locker::protocol::nextRetryDelay(reportRetryDelay) : 2000;
  }
}


// --------------------------------------------------
// Command polling
// --------------------------------------------------

#if SUPERVISED_USB_BENCH
locker::bench::Permit benchPermit;
void readBenchPermit() {
  static char line[16];
  static size_t used = 0;
  static bool invalid = false;
  for (int n = 0; n < 32 && Serial.available(); ++n) {
    const int ch = Serial.read();
    if (ch == '\n') {
      line[used] = 0;
      timeval utc{};
      gettimeofday(&utc, nullptr);
      benchPermit.clear();
      if (!invalid && strcmp(line, "ARM ONE") == 0 && ACTUATION_ENABLED &&
          WiFi.status() == WL_CONNECTED && storageReady && !pendingReport && !reportBlocked &&
          utc.tv_sec >= 1767225600 && doorAllowsPulse()) {
        benchPermit.arm(esp_timer_get_time() / 1000, utc.tv_sec * 1000LL + utc.tv_usec / 1000);
        Serial.printf("Bench armed for ONE new %d ms command; expires in 30 s\n", MAX_PULSE_MS);
      } else {
        Serial.println("Bench disarmed");
      }
      used = 0;
      invalid = false;
    } else if (ch != '\r') {
      if (ch >= 32 && ch <= 126 && used < sizeof(line) - 1) line[used++] = ch;
      else invalid = true;
    }
  }
}
#endif

void poll() {
  String response;

  if (
    request(
      "/v1/device/commands/next",
      "",
      response
    ) != 200
  ) {
    return;
  }

  cJSON* b = cJSON_Parse(response.c_str());

  if (!b) {
    Serial.println("Command response JSON parse failed");
    return;
  }

  String id = stringField(
    b,
    "commandId"
  );

  cJSON* version =
    cJSON_GetObjectItemCaseSensitive(
      b,
      "protocolVersion"
    );

  cJSON* duration =
    cJSON_GetObjectItemCaseSensitive(
      b,
      "pulseMs"
    );

  int64_t issued =
    timestamp(
      stringField(
        b,
        "issuedAt"
      )
    );

  int64_t expires =
    timestamp(
      stringField(
        b,
        "expiresAt"
      )
    );

  int64_t now =
    (int64_t)time(nullptr) * 1000;

  const bool addressed = locker::protocol::commandId(id.c_str()) &&
    stringField(b, "deviceId") == DEVICE_ID && stringField(b, "lockerId") == LOCKER_ID;
  const bool versionAndType = cJSON_IsNumber(version) && version->valuedouble == 1 &&
    stringField(b, "type") == "UNLOCK_PULSE";
  const bool durationValid = cJSON_IsNumber(duration) && duration->valuedouble == duration->valueint &&
    duration->valueint > 0 && duration->valueint <= MAX_PULSE_MS;
  const int pulse = cJSON_IsNumber(duration) ? duration->valueint : 0;
  const char* rejection = locker::protocol::rejection(versionAndType, durationValid,
    issued, expires, now, watermark, ACTUATION_ENABLED);
  cJSON_Delete(b);

  // Never acknowledge malformed identities or commands intended for another device.
  if (!addressed || !storageReady) {
    Serial.println("Command ignored: invalid target/identity or unavailable journal");
    return;
  }
  if (id == consumedId) {
    // Redelivery repeats the recorded result, never the physical pulse.
    pendingReport = true;
    if (!saveJournal()) storageReady = false;
    return;
  }
  if (rejection) {
    consumedId = id;
    outcome = "REJECTED";
    outcomeReason = rejection;
    pendingReport = true;
    // Rejected timestamps (especially future timestamps) cannot advance replay protection.
    if (!saveJournal()) storageReady = false;
    return;
  }

  // Commit consumption before touching the output.
  // Never replay across resets.

  consumedId = id;

  watermark = issued;

  outcome = "UNKNOWN";

  outcomeReason =
    "INTERRUPTED_OR_NOT_STARTED";

  pendingReport = true;

  if (!saveJournal()) {
    storageReady = false;
    return;
  }

  if (
    expires <=
      (int64_t)time(nullptr) * 1000 +
      1000 ||

    WiFi.status() !=
      WL_CONNECTED
  ) {
    outcome =
      "REJECTED";

    outcomeReason =
      "EXPIRED_OR_OFFLINE_BEFORE_ACTIVATION";

    if (!saveJournal()) {
      storageReady = false;
    }

    return;
  }

#if SUPERVISED_USB_BENCH
  if (!benchPermit.consume(esp_timer_get_time() / 1000, issued, pulse, MAX_PULSE_MS)) {
    outcome = "REJECTED";
    outcomeReason = "BENCH_NOT_ARMED";
    if (!saveJournal()) storageReady = false;
    return;
  }
#endif
#if SUPERVISED_USB_BENCH || STAGING_USB_ACTUATION_TEST || OTA_DASHBOARD_PROFILE
  if (!output.prepare()) {
    output.setActive(false);
    outcome = "REJECTED";
    outcomeReason = "PULSE_DRIVER_UNAVAILABLE";
    if (!saveJournal()) storageReady = false;
    return;
  }
#endif
  // Require a fresh stable CLOSED, independent of the historical display state.
  if (WiFi.status() != WL_CONNECTED ||
      expires <= (int64_t)time(nullptr) * 1000 + 1000 || !doorAllowsPulse()) {
    outcome = "REJECTED";
    outcomeReason = "DOOR_NOT_CLOSED_OR_EXPIRED_OR_OFFLINE";
    output.setActive(false);
    if (!saveJournal()) storageReady = false;
    return;
  }

  timeval activationClock{};
  gettimeofday(&activationClock, nullptr);
  auto r =
    actuator->requestPulse(
      pulse,
      millis()
    );

  if (
    r !=
    locker::PulseResult::Started
  ) {
    outcome =
      "REJECTED";

    outcomeReason =
      "ACTUATOR_REJECTED";
    if (r == locker::PulseResult::DriverError) {
      outcome = "UNKNOWN";
      outcomeReason = "DRIVER_START_UNCERTAIN";
    }

    if (!saveJournal()) {
      storageReady = false;
    }

    return;
  }

#if DEVICE_WSS_ENABLED
  locker::live::outputChanged(true);
#endif
  Serial.printf("Output pulse started command=%s at_ms=%lld\n", id.c_str(),
    static_cast<long long>(activationClock.tv_sec) * 1000 + activationClock.tv_usec / 1000);
}


// --------------------------------------------------
// SETUP
// --------------------------------------------------

void begin() {
#if SUPERVISED_USB_BENCH || STAGING_USB_ACTUATION_TEST || OTA_DASHBOARD_PROFILE
  gpio_set_level(GPIO_NUM_26, 0);
#endif
  digitalWrite(OUTPUT_PIN, LOW);
  pinMode(OUTPUT_PIN, OUTPUT);

  Serial.begin(115200);
  // Random boot session ID, independent of wall clock and OTA/command NVS namespaces.
  for (int i = 0; i < 4; ++i) snprintf(bootId + i * 8, 9, "%08lx", static_cast<unsigned long>(esp_random()));
  Serial.printf("Boot %s; reset reason %s\n", bootId, resetReason());

  delay(500);

  Serial.println();
  Serial.println(
    "=== LockerReserve device boot ==="
  );

  // Safe output initialization

  pinMode(
    OUTPUT_PIN,
    OUTPUT
  );

  digitalWrite(
    OUTPUT_PIN,
    LOW
  );

  pinMode(
    DOOR_PIN,
    INPUT_PULLUP
  );


  // Locker controller

  static locker::Locker controller(
    output,
    MAX_PULSE_MS
  );

  actuator =
    &controller;


#if OTA_ENABLED
  if (!locker::identity::load()) {
    Serial.println("OTA profile missing or invalid; USB provisioning required");
    // Request rollback only for an unambiguous pending trial. If IDF
    // cannot restore another slot, park with GPIO LOW for USB recovery.
    otaBegin({}, false, false, false);
    for (;;) delay(1000);
  }
  Serial.println(OTA_IMAGE_MARKER);
#endif
  // Persistent storage

  storageReady =
    prefs.begin(
      COMMAND_JOURNAL_NAMESPACE,
      false
    );

  Serial.print(
    "Preferences storage: "
  );

  Serial.println(
    storageReady
      ? "READY"
      : "FAILED"
  );


  if (
    storageReady &&
    prefs.isKey(
      "journal"
    )
  ) {

    cJSON* j =
      cJSON_Parse(
        prefs
          .getString(
            "journal"
          )
          .c_str()
      );

    cJSON* w =
      j
        ? cJSON_GetObjectItemCaseSensitive(
            j,
            "watermark"
          )
        : nullptr;

    if (
      !j ||
      !cJSON_IsNumber(w)
    ) {
      storageReady =
        false;
    }
    else {

      reportBlocked = cJSON_IsTrue(cJSON_GetObjectItemCaseSensitive(j, "reportBlocked"));
      if (reportBlocked) Serial.println("RESULT REPORT BLOCKED: persisted fault; reconcile before further commands");

      consumedId =
        stringField(
          j,
          "id"
        );

      watermark =
        (int64_t)
        w->valuedouble;

      outcome =
        stringField(
          j,
          "result"
        );

      outcomeReason =
        stringField(
          j,
          "reason"
        );

      pendingReport =
        cJSON_IsTrue(
          cJSON_GetObjectItemCaseSensitive(
            j,
            "pending"
          )
        );

      if (
        consumedId.length() !=
          36 ||

        watermark < 0 ||

        !outcome.length()
      ) {
        storageReady =
          false;
      }
    }

    if (j) {
      cJSON_Delete(j);
    }
  }


  // Reed sensor initial state

  reedTransitions = xQueueCreate(16, sizeof(locker::DoorSensor));
#if DEVICE_WSS_ENABLED
  locker::live::start(doorSnapshot, bootId);
#endif
  if (xTaskCreate(sampleDoorTask, "reed", 2048, nullptr, 2, nullptr) != pdPASS) {
    Serial.println("Reed sampler unavailable; contact UNKNOWN and output inhibited");
  }

#if OTA_ENABLED
  otaBegin({&prefs, request, []() -> uint32_t { return millis(); },
            []() { return actuator->outputState() == locker::OutputState::Inactive &&
                          !pendingReport && !reportBlocked && diagnostics.heartbeatAccepted && doorAllowsPulse(); },
            []() { heartbeat(doorSnapshot()); return diagnostics.heartbeatAccepted; }},
           storageReady, false, false);
#endif
  Serial.println("Connecting to WiFi");
  WiFi.mode(
    WIFI_STA
  );

  WiFi.begin(
    WIFI_SSID,
    WIFI_PASSWORD
  );


  unsigned long wifiStart =
    millis();

  while (
    WiFi.status() !=
      WL_CONNECTED &&

    millis() -
      wifiStart <
      15000
  ) {

    delay(500);

    Serial.print(".");
  }

  Serial.println();


  if (
    WiFi.status() ==
      WL_CONNECTED
  ) {

    Serial.println(
      "WiFi connected"
    );

    Serial.print(
      "IP address: "
    );

    Serial.println(
      WiFi.localIP()
    );

    Serial.print(
      "RSSI: "
    );

    Serial.print(
      WiFi.RSSI()
    );

    Serial.println(
      " dBm"
    );
  }
  else {

    Serial.println(
      "WiFi connection FAILED"
    );

    Serial.print(
      "WiFi status code: "
    );

    Serial.println(
      WiFi.status()
    );
  }


  // --------------------------------------------------
  // NTP
  // --------------------------------------------------

  Serial.println();
  Serial.println(
    "Starting NTP synchronization..."
  );

  // The initial large correction can step UTC. Subsequent small corrections
  // slew the wall clock while GPIO debounce and cutoff stay monotonic.
  sntp_set_sync_mode(SNTP_SYNC_MODE_SMOOTH);
  configTime(
    0,
    0,
    "pool.ntp.org",
    "time.nist.gov"
  );


  if (
    WiFi.status() ==
      WL_CONNECTED
  ) {

    unsigned long ntpStart =
      millis();

    while (
      time(nullptr) <
        1767225600 &&

      millis() -
        ntpStart <
        10000
    ) {

      delay(250);

      Serial.print(".");
    }

    Serial.println();


    if (
      time(nullptr) >=
        1767225600
    ) {

      Serial.println(
        "NTP synchronized"
      );

      Serial.print(
        "Unix time: "
      );

      Serial.println(
        (long)time(nullptr)
      );
    }
    else {

      Serial.println(
        "NTP synchronization FAILED / timed out"
      );
    }
  }


  Serial.println();

  Serial.println(
    "Main locker firmware ready."
  );

  Serial.println(
    "Output inactive."
  );

  Serial.println(
    "CLOSED contact required; only API commands authorize activation."
  );

  Serial.println(
    "================================="
  );
}


// --------------------------------------------------
// LOOP
// --------------------------------------------------

void run() {
  otaCheckHealth();
  diagnostics.observeWifi(WiFi.status() == WL_CONNECTED);


  bool wasActive =
    actuator
      ->outputState() ==
      locker::OutputState::Active;


  const bool connectionLost = wasActive && WiFi.status() != WL_CONNECTED;
  bool reedInterrupted = false;
#if SUPERVISED_USB_BENCH || STAGING_USB_ACTUATION_TEST || OTA_DASHBOARD_PROFILE
  const bool safeContact = doorAllowsPulse();
  reedInterrupted = wasActive && !safeContact;
#endif
#if SUPERVISED_USB_BENCH
  if (WiFi.status() != WL_CONNECTED || !safeContact) benchPermit.clear();
  if (!wasActive) readBenchPermit();
#endif
  if (connectionLost || reedInterrupted) actuator->stop();
  actuator->tick(millis());


  if (
    wasActive
  ) {

    if (
      actuator
        ->outputState() ==
        locker::OutputState::Inactive
    ) {

#if DEVICE_WSS_ENABLED
      locker::live::outputChanged(false);
#endif
      outcome =
        (connectionLost || reedInterrupted) ? "FAILED" : "OUTPUT_PULSE_COMPLETED";

      outcomeReason =
        connectionLost ? "WIFI_LOST_DURING_PULSE" :
        reedInterrupted ? "REED_INTERLOCK_DURING_PULSE" : "LOCAL_DEADLINE_REACHED";


      if (
        !saveJournal()
      ) {

        storageReady =
          false;

        outcome =
          "UNKNOWN";

        outcomeReason =
          "RESULT_STORAGE_FAILED";
      }


      Serial.println(
        "Output inactive; result recorded (not proof of latch state)"
      );
    }


    // No HTTP, TLS, reconnect
    // or storage operations
    // while output is active.

    delay(1);

    return;
  }


  // --------------------------------------------------
  // Drain a bounded number per pass and only with output inactive. Sequence
  // gaps identify diagnostic entries dropped during a long network operation.
  locker::DoorSensor event;
  for (int i = 0; i < 16 && reedTransitions && xQueueReceive(reedTransitions, &event, 0); ++i) {
    Serial.printf("Reed transition seq=%lu state=%s first_raw_ms=%lu debounced_ms=%lu\n",
      (unsigned long)event.sequence(), doorState(event.state(event.stableAt())),
      (unsigned long)event.edgeAt(), (unsigned long)event.stableAt());
  }

  // WIFI RECONNECT
  // --------------------------------------------------

  if (
    WiFi.status() !=
      WL_CONNECTED
  ) {

    doorHeartbeat.disconnected();
    if (
      millis() -
        lastReconnect >=
        10000
    ) {

      lastReconnect =
        millis();

      Serial.println(
        "WiFi disconnected - attempting reconnect..."
      );

      WiFi.reconnect();
    }

    delay(10);

    return;
  }


  // --------------------------------------------------
  // HEARTBEAT
  // --------------------------------------------------

  const uint32_t now = millis();
  if (locker::live::resultDue(pendingReport, storageReady, reportBlocked,
                             now - reportLastAttempt, reportRetryDelay)) {
    report();
    return;
  }
  const auto snapshot = doorSnapshot();
  const uint32_t snapshotNow = millis();
  if (doorHeartbeat.due(snapshot.observation(snapshotNow), snapshotNow)) {
    heartbeat(snapshot);
    otaMarkHealthy(diagnostics.heartbeatAccepted && doorSnapshot().fresh(millis()),
                   storageReady, WiFi.status() == WL_CONNECTED, time(nullptr) >= 1767225600);
    // Give a transition captured during the POST priority over starting a
    // second blocking operation. Periodic retries alone must not starve polls.
    const auto latest = doorSnapshot();
    const auto latestNow = millis();
    if (diagnostics.heartbeatAccepted &&
        latest.observation(latestNow) != snapshot.observation(snapshotNow)) return;
  }


  // --------------------------------------------------
  // COMMAND POLLING
  // --------------------------------------------------

  bool liveConnected = false;
  bool hinted = false;
#if DEVICE_WSS_ENABLED
  liveConnected = locker::live::connected.load();
  hinted = locker::live::wake.exchange(false);
#endif
  if (!pendingReport && !reportBlocked &&
      locker::live::pollDue(millis() - lastPoll, liveConnected, false, hinted)) {
    lastPoll = millis();
    if (diagnostics.canPoll(storageReady) && !otaHealthGateOpen()) poll();
  }

  if (!otaHealthGateOpen() && actuator->outputState() == locker::OutputState::Inactive)
    otaPoll(storageReady, pendingReport || reportBlocked, WiFi.status() == WL_CONNECTED,
            time(nullptr) >= 1767225600
#if DEVICE_WSS_ENABLED
            , locker::live::firmwareHint.exchange(false)
#endif
            );

  delay(1);
}

} // namespace locker::firmware
