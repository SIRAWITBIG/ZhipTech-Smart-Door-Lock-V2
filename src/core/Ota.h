#pragma once
#include "../Config.h"
#include <WebServer.h>
#include <mbedtls/sha256.h>

namespace zdl {
class Ota {
 public:
  void handle(HTTPUpload& upload, bool authorized);
  bool commit();
  void cancel();
  int status() const { return status_; }
  const char* error() const { return error_; }
  const char* version() const { return version_; }
  static uint32_t capacity();

 private:
  void initialize(const String& filename, bool authorized);
  void fail(int status, const char* error);
  bool decodeHeader();
  void write(uint8_t* data, size_t size);
  void finishFile();
  uint8_t header_[128]{};
  uint8_t imageHeader_[24]{};
  char version_[17]{};
  uint32_t size_ = 0;
  size_t received_ = 0;
  size_t headerRead_ = 0;
  size_t imageRead_ = 0;
  int status_ = 400;
  const char* error_ = "missing_firmware";
  bool begun_ = false;
  bool shaActive_ = false;
  bool verified_ = false;
  mbedtls_sha256_context sha_{};
};
}
