#include "WiFiManager.h"
#include "Storage.h"
#include "../services/AccessLogger.h"
#include <esp_wifi.h>

namespace zdl {
WiFiManager network;
namespace {
bool elapsed(uint32_t deadline) {
  return deadline != 0 && static_cast<int32_t>(millis() - deadline) >= 0;
}
}
void WiFiManager::begin(const char* password_wifi_board) {
  password_wifi_board_ = password_wifi_board;
  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  const Settings config = storage.settings();
  if (!storage.ready()) return;
  apOnly_ = storage.apOnly();
  enableAp();
  if (!apOnly_ && config.ssid[0]) connectSaved();
}
void WiFiManager::enableAp() {
  if (ap_) return;
  const Settings config = storage.settings();
  WiFi.mode(WIFI_AP_STA);
  const IPAddress address(192, 168, 4, 1);
  WiFi.softAPConfig(address, address, IPAddress(255, 255, 255, 0));
  ap_ = WiFi.softAP(AP_SSID, password_wifi_board_, 1, false, 4);
  if (ap_) {
    dns_.start(53, "*", WiFi.softAPIP());
    if (!config.administrator.set) {
      Serial.printf("Setup AP: %s | http://%s\n",
                    AP_SSID, WiFi.softAPIP().toString().c_str());
    }
  }
}
bool WiFiManager::fromAp(IPAddress local) const { return ap_ && local == WiFi.softAPIP(); }
bool WiFiManager::localPeer(IPAddress local, IPAddress peer) const {
  if (peer.type() != IPv4 || !peer || peer == local) return false;
  const bool ap = fromAp(local);
  if (!ap && (WiFi.status() != WL_CONNECTED || local != WiFi.localIP())) return false;
  const IPAddress mask = ap ? IPAddress(255, 255, 255, 0) : WiFi.subnetMask();
  return mask && (static_cast<uint32_t>(local) & static_cast<uint32_t>(mask)) ==
                 (static_cast<uint32_t>(peer) & static_cast<uint32_t>(mask));
}
void WiFiManager::connectSaved() {
  const Settings config = storage.settings();
  if (!config.ssid[0]) return;
  strlcpy(ssid_wifi_home_, config.ssid, sizeof(ssid_wifi_home_));
  strlcpy(password_wifi_home_, config.wifiPassword, sizeof(password_wifi_home_));
  candidate_ = false;
  beginAttempt();
}
void WiFiManager::beginAttempt() {
  if (scanning_) {
    esp_wifi_scan_stop();
    WiFi.scanDelete();
    scanning_ = false;
  }
  WiFi.disconnect(false, false);
  WiFi.begin(ssid_wifi_home_, password_wifi_home_[0] ? password_wifi_home_ : nullptr);
  state_ = State::Connecting;
  attemptAt_ = millis();
  retryAt_ = 0;
}
bool WiFiManager::requestConnection(const char* ssid, const char* password) {
  if (queued_ || state_ == State::Connecting) return false;
  strlcpy(ssid_wifi_home_, ssid, sizeof(ssid_wifi_home_));
  strlcpy(password_wifi_home_, password, sizeof(password_wifi_home_));
  queued_ = true;
  candidate_ = true;
  return true;
}
bool WiFiManager::useApOnly() {
  if (!ap_ || (!apOnly_ && !storage.saveApOnly(true))) return false;
  apOnly_ = true;
  disconnectSta_ = true;
  return true;
}
void WiFiManager::tick() {
  if (ap_) dns_.processNextRequest();
  if (disconnectSta_) {
    disconnectSta_ = queued_ = candidate_ = false;
    retryAt_ = 0;
    memset(password_wifi_home_, 0, sizeof(password_wifi_home_));
    WiFi.disconnect(false, false);
    state_ = State::Idle;
  }
  if (queued_) {
    queued_ = false;
    enableAp();
    beginAttempt();
  }
  if (scanning_ && WiFi.scanComplete() != WIFI_SCAN_RUNNING) scanning_ = false;
  const bool connected = WiFi.status() == WL_CONNECTED;
  if (state_ == State::Connecting && connected && WiFi.SSID() == ssid_wifi_home_) {
    state_ = State::Connected;
    if (candidate_) {
      Settings updated = storage.settings();
      strlcpy(updated.ssid, ssid_wifi_home_, sizeof(updated.ssid));
      memset(updated.wifiPassword, 0, sizeof(updated.wifiPassword));
      strlcpy(updated.wifiPassword, password_wifi_home_, sizeof(updated.wifiPassword));
      if (!storage.saveSettings(updated) || (apOnly_ && !storage.saveApOnly(false))) {
        state_ = State::Failed;
        enableAp();
        WiFi.disconnect(false, false);
        retryAt_ = millis() + 20000;
      } else apOnly_ = false;
      candidate_ = false;
    }
    memset(password_wifi_home_, 0, sizeof(password_wifi_home_));
    if (state_ == State::Connected) configTime(0, 0, "time.cloudflare.com", "pool.ntp.org");
  } else if (state_ == State::Connecting && millis() - attemptAt_ >= 15000) {
    state_ = State::Failed;
    candidate_ = false;
    memset(password_wifi_home_, 0, sizeof(password_wifi_home_));
    WiFi.disconnect(false, false);
    enableAp();
    retryAt_ = millis() + 20000;
  } else if (state_ == State::Connected && !connected) {
    state_ = State::Failed;
    enableAp();
    retryAt_ = millis() + 5000;
  }
  if (!apOnly_ && elapsed(retryAt_) && !scanning_) {
    retryAt_ = 0;
    connectSaved();
  }
}
void WiFiManager::startScan() {
  if (scanning_ || state_ == State::Connecting || queued_) return;
  if (scanAt_ && millis() - scanAt_ < 18000 && WiFi.scanComplete() >= 0) return;
  WiFi.scanDelete();
  scanning_ = WiFi.scanNetworks(true, false) == WIFI_SCAN_RUNNING;
  scanAt_ = millis();
}
void WiFiManager::wifiStatus(JsonObject output) const {
  const bool connected = state_ == State::Connected && WiFi.status() == WL_CONNECTED;
  const bool connecting = queued_ || state_ == State::Connecting;
  output["state"] = connected ? "connected" : connecting ? "connecting" :
                    state_ == State::Failed ? "failed" : "idle";
  output["ssid"] = connected ? WiFi.SSID() : (connecting ? String(ssid_wifi_home_) : String());
  if (connected) output["rssi"] = WiFi.RSSI();
  output["ip"] = connected ? WiFi.localIP().toString() : String();
  output["ap"] = ap_;
  output["apOnly"] = apOnly_;
  output["needsChoice"] = !apOnly_ && !storage.settings().ssid[0];
  output["apSsid"] = AP_SSID;
  output["apIp"] = ap_ ? WiFi.softAPIP().toString() : String();
}
void WiFiManager::scanStatus(JsonObject output) {
  startScan();
  const int16_t count = WiFi.scanComplete();
  output["scanning"] = count == WIFI_SCAN_RUNNING;
  output["failed"] = count == WIFI_SCAN_FAILED && state_ != State::Connecting;
  JsonArray entries = output["networks"].to<JsonArray>();
  for (int i = 0; i < count && entries.size() < 24; ++i) {
    const String ssid = WiFi.SSID(i);
    bool duplicate = false;
    for (JsonObject entry : entries) {
      if (entry["ssid"].as<String>() == ssid) { duplicate = true; break; }
    }
    if (ssid.isEmpty() || duplicate) continue;
    JsonObject item = entries.add<JsonObject>();
    item["ssid"] = ssid;
    item["rssi"] = WiFi.RSSI(i);
    item["secured"] = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;
  }
}
}
