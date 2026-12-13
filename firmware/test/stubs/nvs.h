#pragma once
#include <driver/gpio.h>
#include <cstring>
#include <string>
using nvs_handle_t = unsigned;
inline constexpr int ESP_ERR_NVS_NOT_FOUND = 1, NVS_READWRITE = 2;
namespace mock {
inline std::string durable, staged;
inline bool failWrite = false, failRead = false, failCommit = false, mismatch = false;
inline int commits = 0;
}
inline int nvs_open(const char*, int, nvs_handle_t* handle) {
  *handle = 1;
  return ESP_OK;
}
inline int nvs_get_str(nvs_handle_t, const char* key, char* dest, size_t* len) {
  assert(!strcmp(key, "journal"));
  if (mock::failRead || *len <= mock::durable.size()) return -1;
  if (mock::durable.empty()) return ESP_ERR_NVS_NOT_FOUND;
  *len = mock::durable.size() + 1;
  memcpy(dest, mock::durable.c_str(), *len);
  if (mock::mismatch) dest[0] = '?';
  return ESP_OK;
}
inline int nvs_set_str(nvs_handle_t, const char* key, const char* value) {
  assert(!mock::routed && !strcmp(key, "journal"));
  if (mock::failWrite) return -1;
  mock::staged = value;
  return ESP_OK;
}
inline int nvs_commit(nvs_handle_t) {
  if (mock::failCommit) return -1;
  mock::durable = mock::staged;
  ++mock::commits;
  return ESP_OK;
}
