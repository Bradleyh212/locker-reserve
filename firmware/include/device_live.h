#pragma once
#include <atomic>
#include <esp_tls.h>
#include <esp_transport_ws.h>
#include <sys/time.h>
#include "device_live_tls.h"
#include "device_diagnostics.h"
#include "live_poll.h"
#include "door_sensor.h"
#include "observation_clock.h"

// The socket worker owns its TLS objects. The GPIO sampler only enqueues copies;
// the command loop consumes a hint and still runs every existing HTTPS check.
namespace locker::live {
inline std::atomic<bool> connected{false}, wake{false}, firmwareHint{false};
inline const LinkEvents* link = nullptr;
inline std::atomic<bool> deferHandshake{false};
inline std::atomic<unsigned> workerStackFree{0};
inline std::atomic<unsigned> sent{0}, accepted{0}, rejected{0}, serverCoalesced{0}, queueFull{0};
struct OutputEdge { int64_t at; uint32_t sequence; bool active; };
inline QueueHandle_t outputs = nullptr;
inline uint32_t outputSequence = 0; // Only the actuator loop produces output edges.
inline std::atomic<unsigned> outputLost{0}, outputReceived{0}, outputApplied{0},
  outputHistorical{0}, outputDuplicates{0}, outputRejected{0};
inline OutputEdge captureOutput(bool active) {
  timeval wall{};
  gettimeofday(&wall, nullptr);
  return {int64_t(wall.tv_sec) * 1000 + wall.tv_usec / 1000, ++outputSequence, active};
}
inline void outputChanged(const OutputEdge& edge) {
  if (!outputs || xQueueSend(outputs, &edge, 0) != pdTRUE) ++outputLost;
}
struct DoorFrame { int64_t at; uint32_t capturedAt; DoorState state; };
inline QueueHandle_t edges = nullptr;
inline DoorSensor (*snapshot)() = nullptr;
inline const char* boot = nullptr;

inline DoorFrame capture(const DoorSensor& sample) {
  const auto now = millis();
  timeval wall{};
  gettimeofday(&wall, nullptr);
  const auto state = sample.observation(now);
  const auto sampledAt = state == DoorState::Unknown ? now : sample.confirmedAt();
  return {observationUtc(int64_t(wall.tv_sec) * 1000 + wall.tv_usec / 1000, now, sampledAt), now, state};
}
inline void changed(const DoorSensor& sample) {
  if (!edges || !connected.load()) return;
  const DoorFrame frame = capture(sample);
  if (xQueueSend(edges, &frame, 0) != pdTRUE) {
    ++queueFull;
    xQueueOverwrite(edges, &frame);
  }
}
inline bool sendSample(esp_transport_handle_t ws, const DoorFrame& sample, bool v2) {
  if (!sample.at || millis() - sample.capturedAt > 2000 || (!v2 && sample.state == DoorState::Unknown)) return true;
  const char* state = sample.state == DoorState::Closed ? "CLOSED" :
    sample.state == DoorState::Open ? "OPEN" : "UNKNOWN";
  char frame[128];
  const int n = snprintf(frame, sizeof(frame), "{\"boot\":\"%s\",\"state\":\"%s\",\"at\":%lld}",
                         boot, state, (long long)sample.at);
  const auto textFrame = static_cast<ws_transport_opcodes_t>(WS_TRANSPORT_OPCODES_FIN | WS_TRANSPORT_OPCODES_TEXT);
  if (esp_transport_ws_send_raw(ws, textFrame, frame, n, 300) != n) return false;
  ++sent;
  return true;
}
inline const char* runSession(esp_transport_handle_t ws, uint32_t generation) {
  uint32_t lastRead = millis();
  uint32_t pendingSequence = 0, sentAt = 0;
  bool serverAcceptsOutput = false, v2 = false;
  auto initial = capture(snapshot());
  auto reportedDoor = initial.state;
  if (!sendSample(ws, initial, false)) return "initial_send";
  while (WiFi.status() == WL_CONNECTED && link->generation() == generation) {
    if (millis() - lastRead >= 35000) return "read_idle";
    workerStackFree.store(uxTaskGetStackHighWaterMark(nullptr));
    OutputEdge edge;
    if (pendingSequence && millis() - sentAt > 5000) return "output_ack_timeout";
    if (serverAcceptsOutput && !pendingSequence && xQueuePeek(outputs, &edge, 0) == pdTRUE) {
      char frame[128];
      int len = snprintf(frame, sizeof(frame), "{\"boot\":\"%s\",\"output\":\"%s\",\"at\":%lld,\"seq\":%lu}",
        boot, edge.active ? "ACTIVE" : "INACTIVE", (long long)edge.at, (unsigned long)edge.sequence);
      const auto opcode = static_cast<ws_transport_opcodes_t>(WS_TRANSPORT_OPCODES_FIN | WS_TRANSPORT_OPCODES_TEXT);
      if (esp_transport_ws_send_raw(ws, opcode, frame, len, 300) != len) return "output_send";
      pendingSequence = edge.sequence;
      sentAt = millis();
    }
    DoorFrame sample;
    if (xQueueReceive(edges, &sample, 0) == pdTRUE) {
      if (millis() - sample.capturedAt > 2000) sample = capture(snapshot());
      if (!sendSample(ws, sample, v2)) return "sample_send";
      reportedDoor = sample.state;
    } else if (v2 && reportedDoor != DoorState::Unknown) {
      // Only inspect a snapshot here. The sampler still owns all debounced edges.
      const auto current = snapshot();
      if (current.observation(millis()) == DoorState::Unknown) {
        if (!sendSample(ws, capture(current), true)) return "unavailable_send";
        reportedDoor = DoorState::Unknown;
      }
    }
    const int ready = esp_transport_poll_read(ws, 20);
    if (ready < 0) return "poll_error";
    if (ready > 0) {
      char buf[24];
      const int first = esp_transport_read(ws, buf, sizeof(buf), 500);
      const auto opcode = esp_transport_ws_get_read_opcode(ws);
      if (opcode == WS_TRANSPORT_OPCODES_CLOSE) return "peer_close";
      if (first < 0) return "read_error";
      lastRead = millis(); // IDF also returns zero after servicing a ping.
      if (opcode == WS_TRANSPORT_OPCODES_TEXT && esp_transport_ws_get_fin_flag(ws)) {
        const int n = esp_transport_ws_get_read_payload_len(ws);
        if (!completeText(buf, first, n, [&](char* dst, int size) {
              const uint32_t elapsed = millis() - lastRead;
              return elapsed >= 500 ? -1 : esp_transport_read(ws, dst, size, 500 - elapsed);
            })) return "incomplete_text";
        char ack[16];
        const int ackLen = snprintf(ack, sizeof(ack), v2 ? ":%lu" : "out:%lu", (unsigned long)pendingSequence);
        const bool taggedAck = v2 && n == ackLen + 5 && !memcmp(buf, "out:", 4) &&
          memcmp(buf + 5, ack, ackLen) == 0 && buf[4] && strchr("ahdr", buf[4]);
        const bool legacyAck = !v2 && n == ackLen && !memcmp(buf, ack, n);
        if (pendingSequence && (taggedAck || legacyAck)) {
          ++outputReceived;
          if (taggedAck) {
            switch (buf[4]) {
              case 'a': ++outputApplied; break;
              case 'h': ++outputHistorical; break;
              case 'd': ++outputDuplicates; break;
              case 'r': ++outputRejected; break;
            }
          }
          xQueueReceive(outputs, &edge, 0);
          pendingSequence = 0;
        } else if (n == 9 && !memcmp(buf, "output_v2", 9)) {
          v2 = serverAcceptsOutput = true;
          if (initial.state == DoorState::Unknown && !sendSample(ws, capture(snapshot()), true))
            return "initial_send";
        } else if (n == 9 && !memcmp(buf, "output_v1", 9)) serverAcceptsOutput = true;
        else if (n == 4 && !memcmp(buf, "wake", 4)) wake.store(true);
        else if (n == 13 && !memcmp(buf, "ota_available", 13)) firmwareHint.store(true);
        else if (n == 8 && !memcmp(buf, "observed", 8)) ++accepted;
        else if (n == 8 && !memcmp(buf, "rejected", 8)) ++rejected;
        else if (n == 9 && !memcmp(buf, "coalesced", 9)) ++serverCoalesced;
      }
    }
    vTaskDelay(1);
  }
  return "wifi_lost";
}

inline void worker(void*) {
  String origin(API_BASE_URL);
  // Only an https origin is accepted, never redirects, paths or userinfo.
  if (!origin.startsWith("https://")) { vTaskDelete(nullptr); return; }
  String host = origin.substring(8);
  int port = 443;
  int colon = host.indexOf(':');
  if (colon >= 0) { port = host.substring(colon + 1).toInt(); host = host.substring(0, colon); }
  if (!host.length() || host.indexOf('/') >= 0 || host.indexOf('@') >= 0 || port < 1 || port > 65535 ||
      !strlen(API_CA_PEM) || !strlen(DEVICE_TOKEN)) { vTaskDelete(nullptr); return; }
  const String headers = String("Authorization: Bearer ") + DEVICE_TOKEN + "\r\nX-Locker-Output: 1\r\nX-Locker-Observation: 2\r\n";
  uint32_t backoff = 1000;
  for (;;) {
    if (deferHandshake.load() || WiFi.status() != WL_CONNECTED || time(nullptr) < 1767225600) {
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    const auto generation = link->generation();
    auto tls = esp_transport_ssl_init();
    auto ws = tls ? esp_transport_ws_init(tls) : nullptr;
    if (ws) {
      configureWssCa(tls, API_CA_PEM);
      esp_transport_ws_set_path(ws, "/v1/device/live");
      const auto headerStatus = esp_transport_ws_set_headers(ws, headers.c_str());
      if (headerStatus != ESP_OK) {
        Serial.printf("WSS header setup failed code=%d\n", int(headerStatus));
      } else if (esp_transport_connect(ws, host.c_str(), port, 4000) == 0) {
        xQueueReset(edges);
        connected.store(true);
        firmwareHint.store(true);
        wake.store(true);
        const uint32_t started = millis();
        Serial.println("WSS connected");
        const char* reason = runSession(ws, generation);
        connected.store(false);
        const uint32_t duration = millis() - started;
        Serial.printf("WSS disconnected reason=%s session_ms=%lu\n", reason, (unsigned long)duration);
        if (duration > 30000) backoff = 1000;
      } else {
        int tlsCode = 0, verifyFlags = 0;
        const auto error = esp_tls_get_and_clear_last_error(
            esp_transport_get_error_handle(tls), &tlsCode, &verifyFlags);
        Serial.printf("WSS connect failed esp_tls=%d mbedtls=%d verify_flags=0x%x\n",
                      int(error), tlsCode, unsigned(verifyFlags));
      }
      esp_transport_close(ws);
      esp_transport_destroy(ws);
    } else {
      Serial.println("WSS transport allocation failed");
    }
    if (tls) esp_transport_destroy(tls);
    const uint32_t wait = backoff + esp_random() % 500;
    const uint32_t since = millis();
    Serial.printf("WSS retry_ms=%lu heap_low=%u largest_free=%u stack_low=%u\n",
                  (unsigned long)wait, ESP.getMinFreeHeap(), ESP.getMaxAllocHeap(),
                  unsigned(uxTaskGetStackHighWaterMark(nullptr)));
    // A genuine link change invalidates the old socket and retry delay.
    while (link->generation() == generation && millis() - since < wait)
      vTaskDelay(pdMS_TO_TICKS(100));
    backoff = link->generation() == generation ? nextBackoff(backoff) : 1000;
  }
}
inline void start(DoorSensor (*read)(), const char* bootId, const LinkEvents& events) {
  link = &events;
  snapshot = read;
  boot = bootId;
  edges = xQueueCreate(1, sizeof(DoorFrame));
  outputs = xQueueCreate(16, sizeof(OutputEdge));
  if (!outputs || !edges || xTaskCreate(worker, "device-wss", 8192, nullptr, 1, nullptr) != pdPASS) {
    Serial.println("WSS worker unavailable; HTTPS polling");
  }
}
}
