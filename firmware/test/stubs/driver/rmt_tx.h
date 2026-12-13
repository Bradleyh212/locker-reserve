#pragma once
#include <driver/gpio.h>
#include <cstddef>
using rmt_channel_handle_t = int*;
using rmt_encoder_handle_t = int*;
struct rmt_symbol_word_t { unsigned level0, level1, duration0, duration1; };
#define IRAM_ATTR
struct rmt_transmit_config_t { int loop_count; struct { int eot_level, queue_nonblocking; } flags; };
struct rmt_tx_done_event_data_t { size_t num_symbols; };
struct rmt_tx_event_callbacks_t {
  bool (*on_trans_done)(rmt_channel_handle_t, const rmt_tx_done_event_data_t*, void*);
};
struct rmt_copy_encoder_config_t {};
struct rmt_tx_channel_config_t { int clk_src, gpio_num, resolution_hz, mem_block_symbols, trans_queue_depth; };
inline constexpr int RMT_CLK_SRC_DEFAULT = 0;

namespace mock {
inline rmt_tx_event_callbacks_t callbacks{};
inline void* context;
inline size_t symbols = 0;
inline int channel, encoder, starts = 0, drains = 0, releases = 0;
inline bool missingEvent = false, shortEvent = false, eventSent = false;
inline void deliverDone() {
  assert(!eventSent);
  eventSent = true;
  const rmt_tx_done_event_data_t event{symbols - (shortEvent ? 1U : 0U)};
  assert(!callbacks.on_trans_done(&channel, &event, context));
}
inline bool inFlight = false, timeout = false, disableError = false;
}
inline int rmt_new_tx_channel(const rmt_tx_channel_config_t* cfg, rmt_channel_handle_t* handle) {
  assert(!mock::inFlight && cfg->trans_queue_depth == 1 && cfg->resolution_hz == 1000000);
  *handle = &mock::channel;
  return ESP_OK;
}
inline int rmt_new_copy_encoder(const rmt_copy_encoder_config_t*, rmt_encoder_handle_t* handle) {
  *handle = &mock::encoder;
  return ESP_OK;
}
inline int rmt_tx_register_event_callbacks(rmt_channel_handle_t, const rmt_tx_event_callbacks_t* cb, void* arg) {
  mock::callbacks = *cb;
  mock::context = arg;
  return ESP_OK;
}
inline int rmt_enable(rmt_channel_handle_t) { return ESP_OK; }
inline int rmt_transmit(rmt_channel_handle_t, rmt_encoder_handle_t, const rmt_symbol_word_t* data,
                        size_t bytes, const rmt_transmit_config_t* cfg) {
  assert(!mock::inFlight && !cfg->loop_count && !cfg->flags.eot_level && cfg->flags.queue_nonblocking);
  mock::eventSent = false;
  mock::symbols = bytes / sizeof(*data) + 1;
  unsigned ticks = 0;
  for (size_t i = 0; i < bytes / sizeof(*data); ++i) ticks += data[i].duration0 + data[i].duration1;
  assert(ticks && ticks <= 5000000);
  mock::routed = mock::inFlight = true;
  ++mock::starts;
  return ESP_OK;
}
inline int rmt_tx_wait_all_done(rmt_channel_handle_t, int timeout) {
  assert(!mock::routed && mock::inFlight && timeout > 0 && timeout <= 20);
  ++mock::drains;
  if (mock::timeout) return -1;
  if (!mock::missingEvent && !mock::eventSent) mock::deliverDone();
  mock::inFlight = false;
  return ESP_OK;
}
inline int rmt_disable(rmt_channel_handle_t) {
  assert(!mock::routed && !mock::inFlight); // Never enter IDF's running-TX stop path.
  return mock::disableError ? -1 : ESP_OK;
}
inline int rmt_del_channel(rmt_channel_handle_t) {
  assert(!mock::disableError && !mock::inFlight);
  ++mock::releases;
  return ESP_OK;
}
inline int rmt_del_encoder(rmt_encoder_handle_t) {
  assert(!mock::disableError && !mock::inFlight);
  return ESP_OK;
}
