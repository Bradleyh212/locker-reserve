#pragma once
#include "bench_pulse.h"
#include <freertos/FreeRTOS.h>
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
    rmt_tx_event_callbacks_t callbacks{};
    callbacks.on_trans_done = onDone;
    if (rmt_new_tx_channel(&cfg, &channel_) != ESP_OK ||
        rmt_new_copy_encoder(&copy, &encoder_) != ESP_OK ||
        rmt_tx_register_event_callbacks(channel_, &callbacks, this) != ESP_OK ||
        rmt_enable(channel_) != ESP_OK) {
      fault_ = true;
      return false;
    }
    enabled_ = true;
    detached_ = false;
    return true;
  }

  bool startPulse(std::uint32_t durationMs) override {
    // Never rewrite a buffer still owned by the peripheral, even if the
    // actuator has already stopped and the detached waveform is draining.
    if (fault_ || !enabled_ || transmitting_ || detached_) return false;
    const auto count = waveform(durationMs, symbols_);
    expectedSymbols_ = count + 1; // IDF counts the terminating LOW EOF.
    doneSymbols_ = 0; // No transaction submitted on this fresh channel.
    rmt_transmit_config_t tx{};  // loop_count=0, eot_level=0
    tx.flags.queue_nonblocking = 1;
    if (!count || rmt_transmit(channel_, encoder_, symbols_,
        count * sizeof(symbols_[0]), &tx) != ESP_OK) {
      fault_ = true;
      return false;
    }
    transmitting_ = true;
    startedAt_ = millis();
    duration_ = durationMs;
    return true;
  }

  void setActive(bool) override {
    // Disconnect the pad FIRST, even on an interlock or driver failure.
    // The finite TX can finish internally without driving the pin again.
    forceLow();
    detached_ = true;
    if (!transmitting_ && !fault_) release();
  }

  // Classic ESP32 IDF 5.5.5 can spin in a critical section if rmt_disable
  // races the TX-done ISR. IDF enqueues before onDone(). The pinned Arduino
  // loop allocates the ISR and waits on the same core, so it resumes only
  // after ISR exit. doneMux_ alone cannot guarantee that order across cores.
  // See docs/embedded/unlock-reliability.md. Never wait with the pad connected.
  bool finish() {
    if (!transmitting_ || !detached_ || fault_) return false;
    if (rmt_tx_wait_all_done(channel_, 20) != ESP_OK ||
        completedSymbols() != expectedSymbols_) {
      fault_ = true; // Quarantine the handles and buffer until reset.
      return false;
    }
    transmitting_ = false;
    release();
    return !fault_;
  }

  // An early stop must be journaled immediately. Drain later, while idle.
  void drainStopped(uint32_t now) {
    if (detached_ && !fault_ && transmitting_ && now - startedAt_ >= duration_) finish();
  }
  bool healthy() const { return !fault_; }

 private:
  // The ISR never touches GPIO, the journal, or the actuator state. The
  // driver instance has static lifetime, including after a drain timeout.
  uint32_t completedSymbols() {
    portENTER_CRITICAL(&doneMux_);
    const auto count = doneSymbols_;
    portEXIT_CRITICAL(&doneMux_);
    return count;
  }
  static bool IRAM_ATTR onDone(rmt_channel_handle_t, const rmt_tx_done_event_data_t* event,
                               void* context) {
    auto* output = static_cast<GpioOutput*>(context);
    portENTER_CRITICAL_ISR(&output->doneMux_);
    output->doneSymbols_ = event->num_symbols;
    portEXIT_CRITICAL_ISR(&output->doneMux_);
    return false;
  }

  void forceLow() {
    if (gpio_set_level(GPIO_NUM_26, 0) != ESP_OK) fault_ = true;
    esp_rom_gpio_connect_out_signal(GPIO_NUM_26, SIG_GPIO_OUT_IDX, false, false);
    if (gpio_set_pull_mode(GPIO_NUM_26, GPIO_PULLDOWN_ONLY) != ESP_OK) fault_ = true;
    if (gpio_set_direction(GPIO_NUM_26, GPIO_MODE_OUTPUT) != ESP_OK) fault_ = true;
    if (gpio_set_level(GPIO_NUM_26, 0) != ESP_OK) fault_ = true;
  }
  void release() {
    if (enabled_ && rmt_disable(channel_) != ESP_OK) { fault_ = true; return; }
    enabled_ = false;
    if (channel_) {
      const auto result = rmt_del_channel(channel_);
      forceLow(); // deletion can reset the pad configuration
      if (result != ESP_OK) { fault_ = true; return; }
      channel_ = nullptr;
    }
    if (encoder_ && rmt_del_encoder(encoder_) != ESP_OK) { fault_ = true; return; }
    encoder_ = nullptr;
  }
  portMUX_TYPE doneMux_ = portMUX_INITIALIZER_UNLOCKED;
  uint32_t doneSymbols_ = 0;
  uint32_t expectedSymbols_ = 0;
  bool detached_ = true;
  bool transmitting_ = false;
  uint32_t startedAt_ = 0, duration_ = 0;
  bool fault_ = false;
  bool enabled_ = false;
  rmt_channel_handle_t channel_ = nullptr;
  rmt_encoder_handle_t encoder_ = nullptr;
  static_assert(MAX_SYMBOLS + 1 <= 128); // fits in first half of allocated RMT RAM
  rmt_symbol_word_t symbols_[MAX_SYMBOLS]{};
};
}
