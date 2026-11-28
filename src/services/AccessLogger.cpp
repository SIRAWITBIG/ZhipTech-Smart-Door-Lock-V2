#include <atomic>
#include "AccessLogger.h"
#include "../core/Storage.h"
#include "Telegram.h"
#include <esp_timer.h>
#include <time.h>

namespace zdl {
AccessLogger history;
uint32_t uptimeSeconds() { return esp_timer_get_time() / 1000000ULL; }
bool timeSynchronized() { return time(nullptr) >= 1700000000; }
int64_t AccessLogger::wallTime() const {
  const int64_t now = time(nullptr);
  if (now >= 1700000000) return now;
  const uint32_t bootEpoch = browserBootEpoch_.load();
  return bootEpoch ? static_cast<int64_t>(bootEpoch) + uptimeSeconds() : 0;
}
const char* AccessLogger::clockSource() const {
  if (timeSynchronized()) return "ntp";
  return browserBootEpoch_.load() ? "browser" : "none";
}
bool AccessLogger::seedBrowserClock(uint32_t epoch) {
  const uint32_t uptime = uptimeSeconds();
  if (epoch < 1704067200U || epoch >= 4102444800U || epoch <= uptime) return false;
  if (!timeSynchronized()) {
    uint32_t empty = 0;
    browserBootEpoch_.compare_exchange_strong(empty, epoch - uptime);
  }
  return true;
}

const char* methodName(Method method) {
  switch (method) {
    case Method::Rfid: return "rfid";
    case Method::Keypad: return "keypad";
    case Method::Web: return "web";
    default: return "system";
  }
}
const char* eventName(EventType type) {
  switch (type) {
    case EventType::Unlock: return "unlock";
    case EventType::Lock: return "lock";
    case EventType::Denied: return "denied";
    case EventType::Lockout: return "lockout";
    case EventType::Update: return "update";
    case EventType::Configuration: return "configuration";
    default: return "boot";
  }
}
const char* resultName(Result result) {
  switch (result) {
    case Result::Allowed: return "allowed";
    case Result::Denied: return "denied";
    default: return "info";
  }
}

void AccessLogger::begin() {
  queue_ = xQueueCreate(24, sizeof(Event));
  persistent_ = storage.ready();
  if (storage.readEvents(&data_, sizeof(data_)) &&
      (data_.size > MAX_EVENTS || data_.start >= MAX_EVENTS || !data_.nextId)) {
    data_.size = 0;
    data_.start = 0;
    data_.nextId = 1;
  }
  firstBootEvent_ = data_.nextId;
}
void AccessLogger::record(Method method, EventType type, Result result, const char* actor) {
  Event event;
  event.timestamp = wallTime();
  event.uptime = uptimeSeconds();
  event.method = method;
  event.type = type;
  event.result = result;
  strlcpy(event.actor, actor, sizeof(event.actor));
  if (!queue_ || xQueueSend(queue_, &event, 0) != pdTRUE) ++lost_;
}
void AccessLogger::tick(bool flush) {
  Event event;
  while (queue_ && xQueueReceive(queue_, &event, 0) == pdTRUE) {
    if (!event.timestamp) {
      const int64_t now = wallTime();
      if (now) event.timestamp = now - uptimeSeconds() + event.uptime;
    }
    event.id = data_.nextId++;
    data_.events[data_.start] = event;
    data_.start = (data_.start + 1) % MAX_EVENTS;
    if (data_.size < MAX_EVENTS) ++data_.size;
    dirty_ = true;
    telegram.onEvent(event);
  }
  if (!reconciled_) {
    const int64_t now = wallTime();
    if (now) {
      const int64_t bootEpoch = now - uptimeSeconds();
      for (size_t i = 0; i < data_.size; ++i) {
        Event& pending = data_.events[(data_.start + MAX_EVENTS - 1 - i) % MAX_EVENTS];
        if (pending.id < firstBootEvent_) break;
        if (!pending.timestamp) {
          pending.timestamp = bootEpoch + pending.uptime;
          dirty_ = true;
        }
      }
      reconciled_ = true;
    }
  }
  const uint64_t now = esp_timer_get_time() / 1000000ULL;
  if (dirty_ && (flush || now - lastSave_ >= 10)) {
    persistent_ = storage.saveEvents(&data_, sizeof(data_));
    dirty_ = !persistent_;
    lastSave_ = now;
  }
}
bool AccessLogger::clear() {
  // Commit the empty window before publishing it in RAM.
  auto* empty = new (std::nothrow) History{};
  if (!empty) return false;
  empty->nextId = data_.nextId;
  const bool saved = storage.saveEvents(empty, sizeof(History));
  if (saved) {
    data_.start = 0;
    data_.size = 0;
    dirty_ = false;
    persistent_ = true;
  }
  delete empty;
  return saved;
}
const Event& AccessLogger::newest(size_t index) const {
  return data_.events[(data_.start + MAX_EVENTS - 1 - index) % MAX_EVENTS];
}
}
