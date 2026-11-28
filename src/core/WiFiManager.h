#pragma once
#include "../Config.h"
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <WiFi.h>

namespace zdl {
class WiFiManager {
 public:
  void begin(const char* password_wifi_board);
  void tick();
  bool fromAp(IPAddress local) const;
  bool localPeer(IPAddress local, IPAddress peer) const;
  bool requestConnection(const char* ssid, const char* password);
  bool useApOnly();
  void startScan();
  void wifiStatus(JsonObject output) const;
  void scanStatus(JsonObject output);

 private:
  enum class State : uint8_t { Idle, Connecting, Connected, Failed };
  void enableAp();
  void connectSaved();
  void beginAttempt();
  DNSServer dns_;
  State state_ = State::Idle;
  bool ap_ = false;
  bool apOnly_ = false;
  bool disconnectSta_ = false;
  bool queued_ = false;
  bool candidate_ = false;
  bool scanning_ = false;
  const char* password_wifi_board_ = nullptr;
  char ssid_wifi_home_[33]{};
  char password_wifi_home_[65]{};
  uint32_t attemptAt_ = 0;
  uint32_t retryAt_ = 0;
  uint32_t scanAt_ = 0;
};
extern WiFiManager network;
}
