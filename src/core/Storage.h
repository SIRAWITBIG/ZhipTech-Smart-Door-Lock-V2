#pragma once
#include "../Config.h"
#include <Preferences.h>

namespace zdl {
class Storage {
 public:
  bool begin();
  bool ready() const { return ready_; }
  bool saveSettings(const Settings& next);
  bool apOnly();
  bool saveApOnly(bool enabled);
  bool saveCards(const Card* next);
  bool readCard(const char* uid, Card& output);
  Settings settings();
  void snapshotCards(Card* output);
  bool readEvents(void* data, size_t size);
  bool saveEvents(const void* data, size_t size);
  bool reset();

 private:
  Settings settings_;
  Card cards_[MAX_CARDS];
  Preferences nvs_;
  SemaphoreHandle_t mutex_ = nullptr;
  bool ready_ = false;
};

extern Storage storage;
}
