#include <cassert>
#include <fstream>
#include <iterator>
#include <string>
#include "device_live_tls.h"

int main(int argc, char** argv) {
  assert(argc == 3);
  std::string bundle;
  for (int i = 1; i < argc; ++i) {
    std::ifstream cert(argv[i], std::ios::binary);
    assert(cert && cert.peek() != std::ifstream::traits_type::eof());
    bundle.append(std::istreambuf_iterator<char>(cert), {});
  }
  TestTlsTransport tls;
  locker::live::configureWssCa(&tls, bundle.c_str());
  assert(tls.pem == bundle.c_str());
  // The SDK adds one internally. Its effective span must end at the PEM terminator.
  assert(tls.length == static_cast<int>(bundle.size()));
  assert(tls.pem[tls.length] == '\0');
}
