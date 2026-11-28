#pragma once
#include <Arduino.h>

namespace zdl {
constexpr char VERSION[] = "2.0.0";
constexpr char AP_SSID[] = "ZhipTech-SmartDoorLock";
constexpr char OTA_PROJECT[] = "zhiptech-zdl-v2";
constexpr uint8_t LOCK_ANGLE = 90;
constexpr uint8_t UNLOCK_ANGLE = 0;
constexpr size_t MAX_CARDS = 40;
constexpr size_t MAX_EVENTS = 120;
constexpr uint32_t SETTINGS_SCHEMA = 3;
constexpr uint8_t MIN_PIN_LENGTH = 4;
constexpr uint8_t MAX_PIN_LENGTH = 12;
constexpr bool validPinLength(uint8_t length) {
  return length >= MIN_PIN_LENGTH && length <= MAX_PIN_LENGTH;
}
constexpr bool isKeypadSymbol(char key) {
  return (key >= '0' && key <= '9') || (key >= 'A' && key <= 'D') || key == '*' || key == '#';
}

struct Secret {
  uint8_t salt[16]{};
  uint8_t hash[32]{};
  bool set = false;
};

struct Settings {
  uint32_t schema = SETTINGS_SCHEMA;
  Secret administrator;
  Secret pin;
  uint8_t autoLock = 5;
  uint8_t pinAttempts = 5;
  uint16_t lockoutSeconds = 60;
  uint8_t pinLength = 0;  // Occupies a padding byte in the legacy layout.
  uint32_t pinGeneration = 0;
  char ssid[33]{};
  char wifiPassword[65]{};
  char reserved_ap_password[33]{};  // Preserve the V2 NVS layout.
  bool telegramEnabled = false;
  char botToken[96]{};
  char adminChat[24]{};
  char customerChat[24]{};
};
static_assert(sizeof(Settings) == 388 && offsetof(Settings, pinGeneration) == 108,
              "Settings must preserve the original V2 NVS layout");

struct Card {
  char uid[21]{};
  char name[65]{};
  bool enabled = true;
};

enum class Method : uint8_t { System, Rfid, Keypad, Web };
enum class EventType : uint8_t { Boot, Unlock, Lock, Denied, Lockout, Update, Configuration };
enum class Result : uint8_t { Info, Allowed, Denied };
struct Event {
  uint32_t id = 0;
  int64_t timestamp = 0;
  uint32_t uptime = 0;
  Method method = Method::System;
  EventType type = EventType::Boot;
  Result result = Result::Info;
  char actor[65]{};
};
}
