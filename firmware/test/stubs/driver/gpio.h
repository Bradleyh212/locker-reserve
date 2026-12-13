#pragma once
#include <cassert>
#include <cstdint>
inline constexpr int ESP_OK = 0, GPIO_NUM_26 = 26, GPIO_PULLDOWN_ONLY = 1, GPIO_MODE_OUTPUT = 2;
namespace mock {
inline uint32_t now = 0;
inline bool routed = false, gpioError = false;
}
inline uint32_t millis() { return mock::now; }
inline int gpio_set_level(int, int value) { assert(value == 0); return mock::gpioError ? -1 : ESP_OK; }
inline int gpio_set_pull_mode(int, int) { return ESP_OK; }
inline int gpio_set_direction(int, int) { return ESP_OK; }
