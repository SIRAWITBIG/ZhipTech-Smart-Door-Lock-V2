#include "Storage.h"

namespace zdl {
Storage storage;

bool Storage::begin() {
  mutex_ = xSemaphoreCreateMutex();
  if (!mutex_ || !nvs_.begin("zdl-v2", false, "zdl_nvs")) return false;
  if (nvs_.isKey("settings") &&
      (nvs_.getBytesLength("settings") != sizeof(settings_) ||
       nvs_.getBytes("settings", &settings_, sizeof(settings_)) != sizeof(settings_) ||
       (settings_.schema != 2 && settings_.schema != SETTINGS_SCHEMA))) return false;
  if (settings_.schema == 2 || !settings_.pin.set || !validPinLength(settings_.pinLength)) {
    settings_.pinLength = 0;
  }
  settings_.schema = SETTINGS_SCHEMA;
  if (nvs_.isKey("cards") &&
      (nvs_.getBytesLength("cards") != sizeof(cards_) ||
       nvs_.getBytes("cards", cards_, sizeof(cards_)) != sizeof(cards_))) return false;
  ready_ = true;
  return true;
}

bool Storage::saveSettings(const Settings& next) {
  if (!ready_ || nvs_.putBytes("settings", &next, sizeof(next)) != sizeof(next)) return false;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  settings_ = next;
  xSemaphoreGive(mutex_);
  return true;
}

bool Storage::apOnly() { return ready_ && nvs_.getBool("ap_only", false); }

bool Storage::saveApOnly(bool enabled) {
  return ready_ && nvs_.putBool("ap_only", enabled) == sizeof(bool);
}

Settings Storage::settings() {
  if (!ready_) return Settings{};
  xSemaphoreTake(mutex_, portMAX_DELAY);
  Settings snapshot = settings_;
  xSemaphoreGive(mutex_);
  return snapshot;
}

bool Storage::saveCards(const Card* next) {
  if (!ready_ || nvs_.putBytes("cards", next, sizeof(cards_)) != sizeof(cards_)) return false;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  memcpy(cards_, next, sizeof(cards_));
  xSemaphoreGive(mutex_);
  return true;
}

void Storage::snapshotCards(Card* output) {
  if (!ready_) return;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  memcpy(output, cards_, sizeof(cards_));
  xSemaphoreGive(mutex_);
}

bool Storage::readCard(const char* uid, Card& output) {
  if (!ready_) return false;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  bool found = false;
  for (const Card& card : cards_) {
    if (card.uid[0] && strcmp(card.uid, uid) == 0) {
      output = card;
      found = true;
      break;
    }
  }
  xSemaphoreGive(mutex_);
  return found;
}

bool Storage::readEvents(void* data, size_t size) {
  return ready_ && nvs_.isKey("history") && nvs_.getBytesLength("history") == size &&
         nvs_.getBytes("history", data, size) == size;
}

bool Storage::saveEvents(const void* data, size_t size) {
  return ready_ && nvs_.putBytes("history", data, size) == size;
}

bool Storage::reset() { return ready_ && nvs_.clear(); }
}
