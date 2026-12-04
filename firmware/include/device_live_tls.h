#pragma once
#include <cstring>
#include <esp_transport_ssl.h>

namespace locker::live {
inline void configureWssCa(esp_transport_handle_t tls, const char* pem) {
  // ESP-IDF 5.5.5's PEM setter adds the NUL to the length passed to esp-tls.
  esp_transport_ssl_set_cert_data(tls, pem, std::strlen(pem));
}
}
