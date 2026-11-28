#include "Ota.h"
#include "../hardware/DoorController.h"
#include "../generated/OtaPublicKey.h"
#include <Update.h>
#include <esp_ota_ops.h>
#include <esp_app_format.h>
#include <mbedtls/pk.h>

namespace zdl {
namespace {
constexpr size_t MANIFEST = 44;
constexpr uint8_t MAGIC[] = {'Z', 'D', 'L', '2', 'O', 'T', 'A', '1'};
bool supportedVersion(const char* version, const char* installed) {
  unsigned a, b, c, x, y, z;
  char trailing;
  if (sscanf(version, "%3u.%3u.%3u%c", &a, &b, &c, &trailing) != 3 ||
      sscanf(installed, "%3u.%3u.%3u%c", &x, &y, &z, &trailing) != 3) return false;
  for (const char* digit = version; *digit; ++digit) {
    if (*digit != '.' && (*digit < '0' || *digit > '9')) return false;
  }
  return a * 1000000 + b * 1000 + c >= x * 1000000 + y * 1000 + z;
}
}
uint32_t Ota::capacity() {
  const auto* partition = esp_ota_get_next_update_partition(nullptr);
  return partition ? partition->size : 0;
}
void Ota::cancel() {
  if (begun_) Update.abort();
  if (shaActive_) mbedtls_sha256_free(&sha_);
  begun_ = shaActive_ = verified_ = false;
  door.leaveMaintenance();
}
void Ota::fail(int status, const char* error) {
  status_ = status;
  error_ = error;
  cancel();
}
void Ota::initialize(const String& filename, bool authorized) {
  if (status_ == 100 || verified_) {
    fail(400, "multiple_firmware_files");
    return;
  }
  headerRead_ = imageRead_ = received_ = size_ = 0;
  version_[0] = 0;
  if (!authorized) return fail(403, "unauthorized_update");
  if (!filename.endsWith(".bin")) return fail(415, "firmware_extension");
  if (!door.enterMaintenance()) return fail(409, "lock_before_update");
  status_ = 100;
  error_ = "";
}
bool Ota::decodeHeader() {
  if (memcmp(header_, MAGIC, sizeof(MAGIC)) || memcmp(header_ + 12, OTA_PROJECT, sizeof(OTA_PROJECT)) ||
      !memchr(header_ + 28, 0, 16) || header_[44] < 8 || header_[44] > 72) {
    fail(422, "invalid_firmware_metadata");
    return false;
  }
  memcpy(version_, header_ + 28, 16);
  if (!supportedVersion(version_, VERSION)) {
    fail(422, "firmware_version");
    return false;
  }
  size_ = static_cast<uint32_t>(header_[8]) | static_cast<uint32_t>(header_[9]) << 8 |
          static_cast<uint32_t>(header_[10]) << 16 | static_cast<uint32_t>(header_[11]) << 24;
  if (size_ < 4096 || size_ > capacity()) {
    fail(413, "ota_partition_size");
    return false;
  }
  mbedtls_sha256_init(&sha_);
  shaActive_ = true;
  if (mbedtls_sha256_starts(&sha_, 0) || mbedtls_sha256_update(&sha_, header_, MANIFEST)) {
    fail(500, "firmware_digest");
    return false;
  }
  return true;
}
void Ota::write(uint8_t* data, size_t length) {
  if (status_ != 100) return;
  if (headerRead_ < sizeof(header_)) {
    const size_t take = std::min(length, sizeof(header_) - headerRead_);
    memcpy(header_ + headerRead_, data, take);
    headerRead_ += take;
    data += take;
    length -= take;
    if (headerRead_ < sizeof(header_) || !decodeHeader()) return;
  }
  if (imageRead_ < sizeof(imageHeader_)) {
    const size_t take = std::min(length, sizeof(imageHeader_) - imageRead_);
    memcpy(imageHeader_ + imageRead_, data, take);
    imageRead_ += take;
    data += take;
    length -= take;
    if (imageRead_ < sizeof(imageHeader_)) return;
    esp_image_header_t image;
    static_assert(sizeof(image) == sizeof(imageHeader_), "ESP image header size");
    memcpy(&image, imageHeader_, sizeof(image));
    if (image.magic != ESP_IMAGE_HEADER_MAGIC || image.chip_id != ESP_CHIP_ID_ESP32) {
      return fail(422, "firmware_target");
    }
    if (!Update.begin(size_, U_FLASH)) return fail(500, "ota_begin");
    begun_ = true;
    if (Update.write(imageHeader_, sizeof(imageHeader_)) != sizeof(imageHeader_) ||
        mbedtls_sha256_update(&sha_, imageHeader_, sizeof(imageHeader_))) return fail(500, "ota_write");
    received_ = sizeof(imageHeader_);
  }
  if (length > size_ - received_) return fail(413, "firmware_length");
  if (length && (Update.write(data, length) != length || mbedtls_sha256_update(&sha_, data, length))) {
    return fail(500, "ota_write");
  }
  received_ += length;
}
void Ota::finishFile() {
  if (status_ != 100) return;
  if (!begun_ || !shaActive_ || received_ != size_) return fail(422, "firmware_length");
  uint8_t digest[32];
  mbedtls_pk_context key;
  mbedtls_pk_init(&key);
  const bool valid = !mbedtls_sha256_finish(&sha_, digest) &&
                     !mbedtls_pk_parse_public_key(&key,
                       reinterpret_cast<const uint8_t*>(OTA_PUBLIC_KEY), sizeof(OTA_PUBLIC_KEY)) &&
                     !mbedtls_pk_verify(&key, MBEDTLS_MD_SHA256, digest, sizeof(digest), header_ + 45, header_[44]);
  mbedtls_pk_free(&key);
  mbedtls_sha256_free(&sha_);
  shaActive_ = false;
  if (!valid) return fail(422, "firmware_signature");
  verified_ = true;
}
void Ota::handle(HTTPUpload& upload, bool authorized) {
  switch (upload.status) {
    case UPLOAD_FILE_START: initialize(upload.filename, authorized); break;
    case UPLOAD_FILE_WRITE: write(upload.buf, upload.currentSize); break;
    case UPLOAD_FILE_END: finishFile(); break;
    case UPLOAD_FILE_ABORTED: fail(400, "upload_interrupted"); break;
    default: break;
  }
}
bool Ota::commit() {
  if (!verified_) {
    if (status_ == 100) fail(422, "incomplete_firmware");
    return false;
  }
  if (!Update.end(false) || !Update.isFinished()) {
    fail(500, "ota_finalize");
    return false;
  }
  status_ = 200;
  begun_ = verified_ = false;
  return true;
}
}
