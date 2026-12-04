#pragma once

struct TestTlsTransport {
  const char* pem = nullptr;
  int length = -1;
};
using esp_transport_handle_t = TestTlsTransport*;

inline void esp_transport_ssl_set_cert_data(esp_transport_handle_t tls, const char* pem, int length) {
  tls->pem = pem;
  tls->length = length;
}
