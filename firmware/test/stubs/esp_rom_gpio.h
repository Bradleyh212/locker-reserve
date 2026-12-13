#pragma once
#include <driver/gpio.h>
inline void esp_rom_gpio_connect_out_signal(int, int, bool, bool) { mock::routed = false; }
