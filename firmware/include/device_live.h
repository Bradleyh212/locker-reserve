#pragma once
#include <atomic>
#include <esp_transport_ssl.h>
#include <esp_transport_ws.h>
#include <sys/time.h>
#include "door_sensor.h"

// The socket worker owns its TLS objects. The GPIO sampler only enqueues copies;
// the command loop consumes a hint and still runs every existing HTTPS check.
namespace locker::live {
inline std::atomic<bool> connected{false}, wake{false};
inline std::atomic<unsigned> workerStackFree{0};
inline QueueHandle_t edges = nullptr;
inline DoorSensor (*snapshot)() = nullptr;
inline const char* boot = nullptr;

inline void changed(const DoorSensor& sample) {
  if (edges && connected.load()) xQueueSend(edges, &sample, 0);
}
inline bool sendSample(esp_transport_handle_t ws, const DoorSensor& sample) {
  uint32_t at = sample.sampledAt();
  if (!sample.fresh(at) || millis() - at > 2000) return true;
  timeval wall{};
  gettimeofday(&wall, nullptr);
  const int64_t stamp = int64_t(wall.tv_sec) * 1000 + wall.tv_usec / 1000 - (millis() - at);
  char frame[128];
  const int n = snprintf(frame, sizeof(frame), "{\"boot\":\"%s\",\"state\":\"%s\",\"at\":%lld}",
                         boot, sample.canUnlock(at) ? "CLOSED" : "OPEN", (long long)stamp);
  const auto textFrame = static_cast<ws_transport_opcodes_t>(WS_TRANSPORT_OPCODES_FIN | WS_TRANSPORT_OPCODES_TEXT);
  return esp_transport_ws_send_raw(ws, textFrame, frame, n, 300) == n;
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
  const String headers = String("Authorization: Bearer ") + DEVICE_TOKEN + "\r\n";
  uint32_t backoff = 1000;
  for (;;) {
    if (WiFi.status() != WL_CONNECTED || time(nullptr) < 1767225600) { vTaskDelay(pdMS_TO_TICKS(500)); continue; }
    auto tls = esp_transport_ssl_init();
    auto ws = tls ? esp_transport_ws_init(tls) : nullptr;
    if (ws) {
      esp_transport_ssl_set_cert_data(tls, API_CA_PEM, strlen(API_CA_PEM) + 1);
      esp_transport_ws_set_path(ws, "/v1/device/live");
      if (esp_transport_ws_set_headers(ws, headers.c_str()) == ESP_OK &&
          esp_transport_connect(ws, host.c_str(), port, 4000) == 0) {
        xQueueReset(edges);
        connected.store(true);
        wake.store(true);
        uint32_t started = millis(), lastRead = started;
        bool ok = sendSample(ws, snapshot());
        while (ok && WiFi.status() == WL_CONNECTED && millis() - lastRead < 35000) {
          workerStackFree.store(uxTaskGetStackHighWaterMark(nullptr));
          DoorSensor sample;
          if (xQueueReceive(edges, &sample, 0) == pdTRUE) ok = sendSample(ws, sample);
          int ready = esp_transport_poll_read(ws, 20);
          if (ready < 0) break;
          if (ready > 0) {
            char buf[24];
            int n = esp_transport_read(ws, buf, sizeof(buf), 500);
            if (n < 0 || esp_transport_ws_get_read_opcode(ws) == WS_TRANSPORT_OPCODES_CLOSE) break;
            lastRead = millis();
            if (n == 4 && esp_transport_ws_get_read_opcode(ws) == WS_TRANSPORT_OPCODES_TEXT &&
                esp_transport_ws_get_fin_flag(ws) && esp_transport_ws_get_read_payload_len(ws) == 4 &&
                !memcmp(buf, "wake", 4)) wake.store(true);
          }
          vTaskDelay(1);
        }
        connected.store(false);
        if (millis() - started > 30000) backoff = 1000;
      }
      esp_transport_close(ws);
      esp_transport_destroy(ws);
    }
    if (tls) esp_transport_destroy(tls);
    vTaskDelay(pdMS_TO_TICKS(backoff + esp_random() % 500));
    backoff = backoff < 16000 ? backoff * 2 : 30000;
  }
}
inline void start(DoorSensor (*read)(), const char* bootId) {
  snapshot = read;
  boot = bootId;
  edges = xQueueCreate(16, sizeof(DoorSensor));
  if (!edges || xTaskCreate(worker, "device-wss", 8192, nullptr, 1, nullptr) != pdPASS) {
    Serial.println("WSS worker unavailable; HTTPS polling");
  }
}
}
