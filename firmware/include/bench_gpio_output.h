#pragma once
#include "bench_pulse.h"
#include <driver/gpio.h>
#include <driver/rmt_tx.h>
#include <esp_rom_gpio.h>
#include <soc/gpio_sig_map.h>

namespace locker::bench {
// Classic ESP32 only. No looped TX, driver queue or task callback can reassert HIGH.
class GpioOutput final : public LockOutput {
 public:
  bool prepare() {
    if (fault_ || channel_) return false;
    rmt_tx_channel_config_t cfg{};
    cfg.clk_src = RMT_CLK_SRC_DEFAULT;
    cfg.gpio_num = GPIO_NUM_26;
    cfg.resolution_hz = 1000000;
    cfg.mem_block_symbols = 256;
    cfg.trans_queue_depth = 1;
    rmt_copy_encoder_config_t copy{};
    if (rmt_new_tx_channel(&cfg, &channel_) != ESP_OK ||
        rmt_new_copy_encoder(&copy, &encoder_) != ESP_OK ||
        rmt_enable(channel_) != ESP_OK) {
      fault_ = true;
      return false;
    }
    enabled_ = true;
    return true;
  }

  bool startPulse(std::uint32_t durationMs) override {
    auto count = waveform(durationMs, symbols_);
    rmt_transmit_config_t tx{};  // loop_count=0, eot_level=0
    if (!enabled_ || !count || rmt_transmit(channel_, encoder_, symbols_,
        count * sizeof(symbols_[0]), &tx) != ESP_OK) {
      fault_ = true;
      return false;
    }
    return true;
  }

  void setActive(bool) override {
    // Route the preloaded LOW latch to the pad before cancelling a partial transmission.
    gpio_set_level(GPIO_NUM_26, 0);
    esp_rom_gpio_connect_out_signal(GPIO_NUM_26, SIG_GPIO_OUT_IDX, false, false);
    if (enabled_ && rmt_disable(channel_) != ESP_OK) fault_ = true;
    enabled_ = false;
    if (channel_ && rmt_del_channel(channel_) != ESP_OK) fault_ = true;
    channel_ = nullptr;
    if (encoder_ && rmt_del_encoder(encoder_) != ESP_OK) fault_ = true;
    encoder_ = nullptr;
    gpio_set_pull_mode(GPIO_NUM_26, GPIO_PULLDOWN_ONLY);
    gpio_set_direction(GPIO_NUM_26, GPIO_MODE_OUTPUT);
    gpio_set_level(GPIO_NUM_26, 0);
  }
 private:
  bool fault_ = false;
  bool enabled_ = false;
  rmt_channel_handle_t channel_ = nullptr;
  rmt_encoder_handle_t encoder_ = nullptr;
  static_assert(MAX_SYMBOLS + 1 <= 128); // fits in first half of allocated RMT RAM
  rmt_symbol_word_t symbols_[MAX_SYMBOLS]{};
};
}
