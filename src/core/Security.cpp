#include "Security.h"
#include <algorithm>
#include <esp_random.h>
#include <esp_timer.h>
#include <mbedtls/platform_util.h>
#include <sodium/crypto_auth_hmacsha256.h>
#if CONFIG_IDF_TARGET_ESP32
#include <sha/sha_parallel_engine.h>
#endif

namespace zdl {
namespace {
uint64_t seconds() { return esp_timer_get_time() / 1000000ULL; }
constexpr unsigned int KDF_ROUNDS = 120000;
constexpr unsigned int KDF_YIELD_INTERVAL = 1024;
bool constantEqual(const uint8_t* a, const uint8_t* b, size_t length) {
  volatile uint8_t difference = 0;
  for (size_t i = 0; i < length; ++i) difference = difference | (a[i] ^ b[i]);
  return difference == 0;
}
#if CONFIG_IDF_TARGET_ESP32
struct HardwareHmac {
  static constexpr size_t BLOCK_SIZE = 64;
  static constexpr size_t DIGEST_SIZE = crypto_auth_hmacsha256_BYTES;
  alignas(4) uint8_t inner[BLOCK_SIZE];
  alignas(4) uint8_t outer[BLOCK_SIZE];

  explicit HardwareHmac(const char* input, size_t length) {
    memset(inner, 0x36, sizeof(inner));
    memset(outer, 0x5c, sizeof(outer));
    for (size_t i = 0; i < length; ++i) {
      inner[i] ^= static_cast<uint8_t>(input[i]);
      outer[i] ^= static_cast<uint8_t>(input[i]);
    }
  }

  void hash(const uint8_t* data, size_t length, uint8_t* digest) const {
    // Both HMAC messages fit one final SHA-256 block after the key pad.
    uint32_t words[BLOCK_SIZE / sizeof(uint32_t)]{};
    auto* block = reinterpret_cast<uint8_t*>(words);
    memcpy(block, data, length);
    block[length] = 0x80;
    const size_t bits = (sizeof(inner) + length) * 8;
    block[BLOCK_SIZE - 2] = bits >> 8;
    block[BLOCK_SIZE - 1] = bits & 0xff;
    esp_sha_block(SHA2_256, inner, true);
    esp_sha_block(SHA2_256, block, false);
    readDigest(words);

    memset(block + DIGEST_SIZE, 0, BLOCK_SIZE - DIGEST_SIZE);
    block[DIGEST_SIZE] = 0x80;
    block[BLOCK_SIZE - 2] = ((BLOCK_SIZE + DIGEST_SIZE) * 8) >> 8;
    esp_sha_block(SHA2_256, outer, true);
    esp_sha_block(SHA2_256, block, false);
    readDigest(words);
    memcpy(digest, block, DIGEST_SIZE);
    mbedtls_platform_zeroize(words, sizeof(words));
  }

  ~HardwareHmac() { mbedtls_platform_zeroize(this, sizeof(*this)); }

  static void readDigest(uint32_t* words) {
    // This ESP32 SHA engine reports 32-bit state words. HMAC needs digest bytes.
    esp_sha_read_digest_state(SHA2_256, words);
    for (size_t i = 0; i < DIGEST_SIZE / sizeof(uint32_t); ++i) words[i] = __builtin_bswap32(words[i]);
  }
};
#endif

bool derive(const char* input, const Secret& secret, uint8_t* output) {
  // PBKDF2-HMAC-SHA256, RFC 8018 §5.2. A 32-byte key uses only block 1.
  static_assert(sizeof(secret.hash) == crypto_auth_hmacsha256_BYTES);
  const size_t keyLength = strlen(input);
#if CONFIG_IDF_TARGET_ESP32
  const bool useHardware = keyLength <= HardwareHmac::BLOCK_SIZE;
  const HardwareHmac hardware(input, useHardware ? keyLength : 0);
  bool engineLocked = false;
#endif
  crypto_auth_hmacsha256_state prepared;
  if (crypto_auth_hmacsha256_init(&prepared, reinterpret_cast<const uint8_t*>(input), keyLength) != 0) return false;
  crypto_auth_hmacsha256_state round;
  const auto hmac = [&](const uint8_t* data, size_t length, uint8_t* digest) {
#if CONFIG_IDF_TARGET_ESP32
    if (engineLocked) {
      hardware.hash(data, length, digest);
      return;
    }
#endif
    round = prepared;
    crypto_auth_hmacsha256_update(&round, data, length);
    crypto_auth_hmacsha256_final(&round, digest);
  };
  uint8_t saltBlock[sizeof(secret.salt) + 4]{};
  memcpy(saltBlock, secret.salt, sizeof(secret.salt));
  saltBlock[sizeof(saltBlock) - 1] = 1;
  uint32_t previous[sizeof(secret.hash) / sizeof(uint32_t)];
  uint32_t result[sizeof(previous) / sizeof(uint32_t)];
  auto* previousBytes = reinterpret_cast<uint8_t*>(previous);
  for (unsigned int start = 0; start < KDF_ROUNDS; start += KDF_YIELD_INTERVAL) {
#if CONFIG_IDF_TARGET_ESP32
    // Release the SHA engine before yielding, and fall back to software if it is busy.
    engineLocked = useHardware && esp_sha_try_lock_engine(SHA2_256);
    if (engineLocked) esp_sha_set_mode(SHA2_256);
#endif
    unsigned int iteration = start;
    if (iteration == 0) {
      hmac(saltBlock, sizeof(saltBlock), previousBytes);
      memcpy(result, previous, sizeof(result));
      ++iteration;
    }
    const unsigned int end = std::min(start + KDF_YIELD_INTERVAL, KDF_ROUNDS);
    for (; iteration < end; ++iteration) {
      hmac(previousBytes, sizeof(previous), previousBytes);
      for (size_t index = 0; index < sizeof(result) / sizeof(result[0]); ++index) result[index] ^= previous[index];
    }
#if CONFIG_IDF_TARGET_ESP32
    if (engineLocked) esp_sha_unlock_engine(SHA2_256);
#endif
    if (end < KDF_ROUNDS) vTaskDelay(1);
  }
  memcpy(output, result, sizeof(result));
  mbedtls_platform_zeroize(result, sizeof(result));
  mbedtls_platform_zeroize(previous, sizeof(previous));
  mbedtls_platform_zeroize(&round, sizeof(round));
  mbedtls_platform_zeroize(&prepared, sizeof(prepared));
  return true;
}
}

void Security::randomHex(char* output, size_t size) {
  const char hex[] = "0123456789abcdef";
  for (size_t i = 0; i + 1 < size; i += 2) {
    const uint8_t value = static_cast<uint8_t>(esp_random());
    output[i] = hex[value >> 4];
    output[i + 1] = hex[value & 15];
  }
  output[size - 1] = 0;
}
bool Security::makeSecret(const char* input, Secret& target) {
  Secret next;
  esp_fill_random(next.salt, sizeof(next.salt));
  next.set = derive(input, next, next.hash);
  if (next.set) target = next;
  return next.set;
}
bool Security::verifySecret(const char* input, const Secret& target) {
  uint8_t candidate[32]{};
  const bool match = target.set && derive(input, target, candidate) &&
                     constantEqual(candidate, target.hash, sizeof(candidate));
  mbedtls_platform_zeroize(candidate, sizeof(candidate));
  return match;
}
bool Security::validPin(const String& value) {
  if (value.length() < MIN_PIN_LENGTH || value.length() > MAX_PIN_LENGTH) return false;
  for (char c : value) if (!isKeypadSymbol(c)) return false;
  return true;
}
bool Security::sameOrigin(WebServer& server) {
  const String origin = server.header("Origin");
  String host = server.hostHeader();
  const String local = server.client().localIP().toString();
  if (host != local && host != local + ":80") return false;
  return origin == String("http://") + host;
}
bool Security::authorize(WebServer& server, bool mutation) {
  active_ = nullptr;
  const String cookies = server.header("Cookie");
  int start = 0;
  while (start < static_cast<int>(cookies.length())) {
    int end = cookies.indexOf(';', start);
    if (end < 0) end = cookies.length();
    String value = cookies.substring(start, end);
    value.trim();
    if (value.startsWith("zdl_sid=") && value.length() == 56) {
      for (Session& item : sessions_) {
        if (item.expires <= seconds() || !constantEqual(
            reinterpret_cast<const uint8_t*>(value.c_str() + 8),
            reinterpret_cast<const uint8_t*>(item.token), 48)) continue;
        if (mutation) {
          String header = server.header("X-CSRF-Token");
          if (!sameOrigin(server) || header.length() != 48 ||
              !constantEqual(reinterpret_cast<const uint8_t*>(header.c_str()),
                             reinterpret_cast<const uint8_t*>(item.csrf), 48)) return false;
        }
        active_ = &item;
        return true;
      }
    }
    start = end + 1;
  }
  return false;
}
void Security::openSession(WebServer& server) {
  Session* slot = &sessions_[0];
  for (Session& item : sessions_) {
    if (item.expires <= seconds()) {
      slot = &item;
      break;
    }
    if (item.expires < slot->expires) slot = &item;
  }
  randomHex(slot->token, sizeof(slot->token));
  randomHex(slot->csrf, sizeof(slot->csrf));
  slot->expires = seconds() + 1800;
  active_ = slot;
  server.sendHeader("Set-Cookie", String("zdl_sid=") + slot->token +
                    "; Max-Age=1800; Path=/; HttpOnly; SameSite=Strict");
}
void Security::revokeAll() {
  for (Session& session : sessions_) session = {};
  active_ = nullptr;
}
}
