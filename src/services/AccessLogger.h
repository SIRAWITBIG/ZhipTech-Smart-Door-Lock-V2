#pragma once
#include "../Config.h"
#include <atomic>

namespace zdl {
class AccessLogger {
 public:
  void begin();
  void record(Method method, EventType type, Result result, const char* actor);
  void tick(bool flush = false);
  bool clear();
  size_t size() const { return data_.size; }
  const Event& newest(size_t index) const;
  bool persistent() const { return persistent_; }
  uint32_t lost() const { return lost_.load(); }
  int64_t wallTime() const;
  const char* clockSource() const;
  bool seedBrowserClock(uint32_t epoch);

 private:
  struct History {
    uint32_t nextId = 1;
    uint16_t start = 0;
    uint16_t size = 0;
    Event events[MAX_EVENTS];
  };
  History data_;
  QueueHandle_t queue_ = nullptr;
  std::atomic<uint32_t> lost_{0};
  std::atomic<uint32_t> browserBootEpoch_{0};
  uint32_t firstBootEvent_ = 1;
  bool reconciled_ = false;
  bool dirty_ = false;
  bool persistent_ = false;
  uint64_t lastSave_ = 0;
};
extern AccessLogger history;
const char* methodName(Method method);
const char* eventName(EventType type);
const char* resultName(Result result);
uint32_t uptimeSeconds();
bool timeSynchronized();
}
