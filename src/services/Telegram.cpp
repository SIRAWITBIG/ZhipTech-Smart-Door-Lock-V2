#include "Telegram.h"
#include "AccessLogger.h"
#include "../core/Storage.h"
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <WiFi.h>

extern const uint8_t caBundleStart[] asm("_binary_x509_crt_bundle_start");
extern const uint8_t caBundleEnd[] asm("_binary_x509_crt_bundle_end");

namespace zdl {
Telegram telegram;
void Telegram::begin() {
  queue_ = xQueueCreate(8, sizeof(Message));
  if (queue_ && xTaskCreatePinnedToCore(worker, "zdl-telegram", 8192, this, 1, nullptr, 0) != pdPASS) {
    vQueueDelete(queue_);
    queue_ = nullptr;
  }
}
bool Telegram::enqueue(const char* text, bool customer) {
  if (!queue_) return false;
  Message item{};
  strlcpy(item.text, text, sizeof(item.text));
  item.customer = customer;
  state_.store(State::Queued);
  if (xQueueSend(queue_, &item, 0) == pdTRUE) return true;
  state_.store(State::Failed);
  return false;
}
bool Telegram::test() {
  const uint32_t now = uptimeSeconds() + 1;
  if (lastTest_ && now - lastTest_ < 15) return false;
  if (!enqueue("ทดสอบการแจ้งเตือน Smart Door Lock", true)) return false;
  lastTest_ = now;
  return true;
}
void Telegram::onEvent(const Event& event) {
  if (!storage.settings().telegramEnabled) return;
  const char* message = nullptr;
  bool customer = false;
  switch (event.type) {
    case EventType::Unlock: message = "มีการปลดล็อก Smart Door Lock"; customer = true; break;
    case EventType::Denied:
      if (event.method == Method::Rfid) message = "พบบัตร RFID ที่ไม่ได้รับอนุญาต";
      break;
    case EventType::Lockout: message = "คีย์แพดถูกระงับชั่วคราวหลังกรอก PIN ผิดหลายครั้ง"; break;
    case EventType::Update: message = "รับเฟิร์มแวร์ใหม่แล้ว อุปกรณ์จะรีสตาร์ต"; break;
    case EventType::Boot: message = "Smart Door Lock เริ่มทำงาน"; break;
    default: break;
  }
  if (!message) return;
  const uint32_t now = uptimeSeconds() + 1;
  uint32_t& last = lastEvent_[static_cast<uint8_t>(event.type)];
  if (last && now - last < 20) return;
  if (enqueue(message, customer)) last = now;
}
bool Telegram::send(const Settings& config, const char* chat, const char* message) {
  if (!chat[0]) return true;
  JsonDocument payload;
  payload["chat_id"] = chat;
  payload["text"] = message;
  String body;
  serializeJson(payload, body);
  const String url = String("https://api.telegram.org/bot") + config.botToken + "/sendMessage";
  for (unsigned attempt = 0; attempt < 2; ++attempt) {
    if (WiFi.status() != WL_CONNECTED) return false;
    WiFiClientSecure connection;
    connection.setCACertBundle(caBundleStart, caBundleEnd - caBundleStart);
    connection.setHandshakeTimeout(5);
    HTTPClient request;
    request.setConnectTimeout(3500);
    request.setTimeout(5000);
    if (!request.begin(connection, url)) return false;
    request.addHeader("Content-Type", "application/json");
    const int code = request.POST(body);
    bool ok = false;
    if (code == 200) {
      JsonDocument result;
      const auto filter = []() {
        JsonDocument document;
        document["ok"] = true;
        return document;
      }();
      ok = !deserializeJson(result, request.getString(), DeserializationOption::Filter(filter)) &&
           result["ok"].as<bool>();
    }
    request.end();
    if (ok) return true;
    if (code >= 200 && code < 500) return false;
    if (attempt == 0) vTaskDelay(pdMS_TO_TICKS(2500));
  }
  return false;
}
void Telegram::worker(void* owner) {
  auto& self = *static_cast<Telegram*>(owner);
  for (;;) {
    Message item;
    xQueueReceive(self.queue_, &item, portMAX_DELAY);
    const Settings config = storage.settings();
    if (!config.telegramEnabled || !config.botToken[0]) {
      self.state_.store(State::Idle);
    } else if (WiFi.status() != WL_CONNECTED) {
      self.state_.store(State::Offline);
    } else if (!timeSynchronized()) {
      self.state_.store(State::Time);
    } else {
      self.state_.store(State::Sending);
      const bool admin = send(config, config.adminChat, item.text);
      const bool customer = !item.customer || !strcmp(config.adminChat, config.customerChat) ||
                            send(config, config.customerChat, item.text);
      self.state_.store(admin && customer ? State::Sent : State::Failed);
    }
  }
}
const char* Telegram::status() const {
  if (!storage.settings().telegramEnabled) return "disabled";
  switch (state_.load()) {
    case State::Queued: return "queued";
    case State::Sending: return "sending";
    case State::Sent: return "sent";
    case State::Offline: return "offline";
    case State::Time: return "time-unsynced";
    case State::Failed: return "failed";
    default: return "ready";
  }
}
}
