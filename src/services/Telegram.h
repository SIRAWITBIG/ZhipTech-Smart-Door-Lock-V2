#pragma once
#include "../Config.h"
#include <atomic>

namespace zdl {
class Telegram {
 public:
  void begin();
  void onEvent(const Event& event);
  bool test();
  const char* status() const;

 private:
  enum class State : uint8_t { Idle, Queued, Sending, Sent, Offline, Time, Failed };
  struct Message { char text[160]; bool customer; };
  bool enqueue(const char* text, bool customer);
  static void worker(void* owner);
  static bool send(const Settings& config, const char* chat, const char* message);
  QueueHandle_t queue_ = nullptr;
  std::atomic<State> state_{State::Idle};
  uint32_t lastEvent_[7]{};
  uint32_t lastTest_ = 0;
};
extern Telegram telegram;
}
