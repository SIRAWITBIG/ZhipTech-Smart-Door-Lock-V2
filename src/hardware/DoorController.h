#pragma once
#include "../Config.h"
#include <atomic>

namespace zdl {
struct DoorStatus {
  bool commandedLocked = true;
  bool servoAttached = false;
  bool rfidDetected = false;
  bool pinChecking = false;
  uint32_t countdownMs = 0;
  uint32_t lockoutMs = 0;
};
enum class PinSetupPhase : uint8_t { Idle, Entry, Confirm, Mismatch, Ready, Saving, Saved, Failed, Expired };
struct PinSetupStatus {
  PinSetupPhase phase = PinSetupPhase::Idle;
  uint8_t length = 0;
  uint8_t entered = 0;
  bool active() const {
    return phase == PinSetupPhase::Entry || phase == PinSetupPhase::Confirm ||
           phase == PinSetupPhase::Mismatch || phase == PinSetupPhase::Ready || phase == PinSetupPhase::Saving;
  }
};

class DoorController {
 public:
  void begin();
  void tick();
  bool webCommand(bool unlock);
  DoorStatus status();
  bool enterMaintenance();
  void leaveMaintenance() { maintenance_.store(false); }
  void startEnrollment();
  void cancelEnrollment();
  String enrolledUid();
  uint32_t enrollmentRemaining();
  bool startPinSetup(uint8_t length);
  void cancelPinSetup();
  PinSetupStatus pinSetupStatus();
  void queuePinSetup();
  bool takePinSetupResult(Secret& secret, uint8_t& length);
  void finishPinSetup(bool saved);
  bool takeLearnedPinLength(uint32_t& generation, uint8_t& length);

 private:
  void lock(Method method, bool feedback);
  void unlock(Method method, const char* actor);
  void deny(Method method, EventType type, const char* actor);
  void updateFeedback(uint32_t now);
  void processCard();
  void processKey();
  void clearPin();
  void clearPinSetupDigits();
  bool processPinSetupKey(char key, uint32_t now);
  static void pinWorker(void* owner);

  enum class Feedback : uint8_t { None, Granted, Locked, Denied };
  enum class PinOperation : uint8_t { Verify, Setup };
  struct PinJob { char value[MAX_PIN_LENGTH + 1]; Secret secret; uint32_t generation; PinOperation operation; };
  struct PinResult { bool verified; uint32_t generation; uint8_t length; };
  struct PinSetupResult { Secret secret; uint32_t generation; uint8_t length; };

  Feedback feedback_ = Feedback::None;
  uint32_t feedbackAt_ = 0;
  uint32_t keyBeepAt_ = 0;
  bool keyBeeping_ = false;
  bool buzzerOn_ = false;
  bool locked_ = true;
  bool servoAttached_ = false;
  bool rfidDetected_ = false;
  uint32_t lockAt_ = 0;
  uint32_t blockedAt_ = 0;
  uint32_t currentGeneration_ = 0;
  uint8_t failures_ = 0;
  char pin_[MAX_PIN_LENGTH + 1]{};
  size_t pinSize_ = 0;
  bool pinOverflow_ = false;
  bool pinReady_ = false;
  bool pinPending_ = false;
  uint32_t lastKey_ = 0;
  std::atomic<bool> maintenance_{false};
  SemaphoreHandle_t motion_ = nullptr;
  QueueHandle_t webCommands_ = nullptr;
  QueueHandle_t pinJobs_ = nullptr;
  QueueHandle_t pinResults_ = nullptr;
  QueueHandle_t pinSetupResults_ = nullptr;
  portMUX_TYPE latch_ = portMUX_INITIALIZER_UNLOCKED;
  DoorStatus reported_;
  uint32_t enrollAt_ = 0;
  char enrolled_[21]{};
  PinSetupStatus pinSetup_;
  uint32_t pinSetupGeneration_ = 0;
  uint32_t pinSetupUntil_ = 0;
  char firstPin_[MAX_PIN_LENGTH + 1]{};
  char setupPin_[MAX_PIN_LENGTH + 1]{};
  uint32_t learnedPinGeneration_ = 0;
  uint8_t learnedPinLength_ = 0;
};
extern DoorController door;
}
