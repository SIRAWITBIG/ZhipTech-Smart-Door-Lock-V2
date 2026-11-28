#include "DoorController.h"
#include "../PinConfig.h"
#include "../core/Storage.h"
#include "../core/Security.h"
#include "../services/AccessLogger.h"
#include <SPI.h>
#include <MFRC522.h>
#include <Keypad.h>
#include <ESP32Servo.h>
#include <mbedtls/platform_util.h>

namespace zdl {
DoorController door;
namespace {
Servo servo;
MFRC522 reader(RFID_SS, RFID_RST);
char keys[4][4] = {
  {'A', '2', '3', '1'}, {'B', '5', '6', '4'}, {'C', '8', '9', '7'}, {'D', '0', '#', '*'}
};
byte rows[] = {32, 33, 25, 26};
byte columns[] = {13, 14, 12, 27};
Keypad keypad(makeKeymap(keys), rows, columns, 4, 4);

uint32_t remaining(uint32_t target, uint32_t now) {
  if (!target) return 0;
  const int32_t delta = static_cast<int32_t>(target - now);
  return delta > 0 ? delta : 0;
}
}

void DoorController::begin() {
  for (uint8_t pin : {GREEN_LED, RED_LED, BUZZER_PIN}) {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, LOW);
  }
  servo.setPeriodHertz(50);
  servo.attach(SERVO_PIN);
  servoAttached_ = servo.attached();
  if (servoAttached_) servo.write(LOCK_ANGLE);
  SPI.begin(RFID_SCK, RFID_MISO, RFID_MOSI, RFID_SS);
  reader.PCD_Init();
  const byte version = reader.PCD_ReadRegister(MFRC522::VersionReg);
  rfidDetected_ = version != 0 && version != 0xFF;
  motion_ = xSemaphoreCreateMutex();
  webCommands_ = xQueueCreate(4, sizeof(bool));
  pinJobs_ = xQueueCreate(1, sizeof(PinJob));
  pinResults_ = xQueueCreate(1, sizeof(PinResult));
  pinSetupResults_ = xQueueCreate(1, sizeof(PinSetupResult));
  // Keep the yielding PIN worker off the Wi-Fi core.
  if (!pinJobs_ || !pinResults_ || !pinSetupResults_ ||
      xTaskCreatePinnedToCore(pinWorker, "zdl-pin", 6144, this, 1, nullptr, 1) != pdPASS) {
    if (pinJobs_) vQueueDelete(pinJobs_);
    if (pinResults_) vQueueDelete(pinResults_);
    if (pinSetupResults_) vQueueDelete(pinSetupResults_);
    pinJobs_ = nullptr;
    pinResults_ = nullptr;
    pinSetupResults_ = nullptr;
  }
}
void DoorController::pinWorker(void* owner) {
  auto& self = *static_cast<DoorController*>(owner);
  for (;;) {
    PinJob job;
    xQueueReceive(self.pinJobs_, &job, portMAX_DELAY);
    const uint8_t length = strlen(job.value);
    if (job.operation == PinOperation::Setup) {
      PinSetupResult result{{}, job.generation, length};
      Security::makeSecret(job.value, result.secret);
      xQueueOverwrite(self.pinSetupResults_, &result);
      mbedtls_platform_zeroize(&result, sizeof(result));
    } else {
      PinResult result{Security::verifySecret(job.value, job.secret), job.generation, length};
      xQueueOverwrite(self.pinResults_, &result);
    }
    mbedtls_platform_zeroize(&job, sizeof(job));
  }
}
void DoorController::lock(Method method, bool feedback) {
  if (!motion_) return;
  xSemaphoreTake(motion_, portMAX_DELAY);
  if (servoAttached_) servo.write(LOCK_ANGLE);
  locked_ = true;
  lockAt_ = 0;
  xSemaphoreGive(motion_);
  if (feedback) {
    feedback_ = Feedback::Locked;
    feedbackAt_ = millis();
  } else if (feedback_ == Feedback::Granted) {
    feedback_ = Feedback::None;
  }
  history.record(method, EventType::Lock, Result::Info,
                 method == Method::Web ? "Administrator" : "Auto Lock");
}
void DoorController::unlock(Method method, const char* actor) {
  if (!motion_ || !servoAttached_ || !storage.ready()) {
    deny(method, EventType::Denied, "Controller unavailable");
    return;
  }
  const Settings config = storage.settings();
  xSemaphoreTake(motion_, portMAX_DELAY);
  if (maintenance_.load()) {
    xSemaphoreGive(motion_);
    deny(method, EventType::Denied, "Controller unavailable");
    return;
  }
  servo.write(UNLOCK_ANGLE);
  locked_ = false;
  lockAt_ = millis() + static_cast<uint32_t>(config.autoLock) * 1000;
  if (!lockAt_) ++lockAt_;
  xSemaphoreGive(motion_);
  feedback_ = Feedback::Granted;
  feedbackAt_ = millis();
  history.record(method, EventType::Unlock, Result::Allowed, actor);
}
void DoorController::deny(Method method, EventType type, const char* actor) {
  feedback_ = Feedback::Denied;
  feedbackAt_ = millis();
  history.record(method, type, Result::Denied, actor);
}
void DoorController::updateFeedback(uint32_t now) {
  const uint32_t elapsed = now - feedbackAt_;
  bool buzzer = false;
  bool red = false;
  switch (feedback_) {
    case Feedback::Granted: buzzer = elapsed < 100; break;
    case Feedback::Locked: buzzer = elapsed < 100; red = elapsed < 500; break;
    case Feedback::Denied:
      red = elapsed < 1600;
      buzzer = red && elapsed / 500 < 3 && elapsed % 500 < 100;
      break;
    default: break;
  }
  keyBeeping_ = keyBeeping_ && now - keyBeepAt_ < 35;
  buzzer = buzzer || keyBeeping_;
  if (buzzer != buzzerOn_) {
    digitalWrite(BUZZER_PIN, buzzer ? HIGH : LOW);
    buzzerOn_ = buzzer;
  }
  digitalWrite(GREEN_LED, locked_ ? LOW : HIGH);
  digitalWrite(RED_LED, red ? HIGH : LOW);
}
bool DoorController::webCommand(bool unlockDoor) {
  return motion_ && webCommands_ && status().servoAttached && (!unlockDoor || !maintenance_.load()) &&
         xQueueSend(webCommands_, &unlockDoor, 0) == pdTRUE;
}
bool DoorController::enterMaintenance() {
  if (!motion_ || xSemaphoreTake(motion_, pdMS_TO_TICKS(25)) != pdTRUE) return false;
  const bool allowed = locked_ && !maintenance_.load();
  if (allowed) maintenance_.store(true);
  xSemaphoreGive(motion_);
  return allowed;
}
DoorStatus DoorController::status() {
  portENTER_CRITICAL(&latch_);
  const DoorStatus snapshot = reported_;
  portEXIT_CRITICAL(&latch_);
  return snapshot;
}
void DoorController::startEnrollment() {
  const uint32_t until = millis() + 30000;
  portENTER_CRITICAL(&latch_);
  enrolled_[0] = 0;
  enrollAt_ = until ? until : 1;
  portEXIT_CRITICAL(&latch_);
}
void DoorController::cancelEnrollment() {
  portENTER_CRITICAL(&latch_);
  enrollAt_ = 0;
  enrolled_[0] = 0;
  portEXIT_CRITICAL(&latch_);
}
String DoorController::enrolledUid() {
  char uid[sizeof(enrolled_)]{};
  const uint32_t now = millis();
  portENTER_CRITICAL(&latch_);
  if (remaining(enrollAt_, now)) memcpy(uid, enrolled_, sizeof(uid));
  portEXIT_CRITICAL(&latch_);
  return String(uid);
}
uint32_t DoorController::enrollmentRemaining() {
  const uint32_t now = millis();
  portENTER_CRITICAL(&latch_);
  const uint32_t timeLeft = remaining(enrollAt_, now);
  if (!timeLeft) enrollAt_ = 0;
  portEXIT_CRITICAL(&latch_);
  return timeLeft;
}
void DoorController::processCard() {
  if (!rfidDetected_ || !reader.PICC_IsNewCardPresent() || !reader.PICC_ReadCardSerial()) return;
  const char alphabet[] = "0123456789ABCDEF";
  char uid[21]{};
  const byte size = reader.uid.size;
  if (size == 4 || size == 7 || size == 10) {
    for (byte i = 0; i < size; ++i) {
      uid[2 * i] = alphabet[reader.uid.uidByte[i] >> 4];
      uid[2 * i + 1] = alphabet[reader.uid.uidByte[i] & 15];
    }
  }
  reader.PICC_HaltA();
  reader.PCD_StopCrypto1();
  if (!uid[0]) return;
  const uint32_t now = millis();
  portENTER_CRITICAL(&latch_);
  const bool enrolling = remaining(enrollAt_, now) != 0;
  if (enrolling && !enrolled_[0]) memcpy(enrolled_, uid, sizeof(uid));
  portEXIT_CRITICAL(&latch_);
  if (enrolling) return;
  Card card;
  const bool known = storage.readCard(uid, card);
  if (known && card.enabled) unlock(Method::Rfid, card.name);
  else deny(Method::Rfid, EventType::Denied, known ? card.name : "Unregistered card");
}

void DoorController::clearPin() {
  pinSize_ = 0;
  pinOverflow_ = false;
  pinReady_ = false;
  mbedtls_platform_zeroize(pin_, sizeof(pin_));
}
void DoorController::clearPinSetupDigits() {
  pinSetup_.entered = 0;
  mbedtls_platform_zeroize(firstPin_, sizeof(firstPin_));
  mbedtls_platform_zeroize(setupPin_, sizeof(setupPin_));
}
bool DoorController::startPinSetup(uint8_t length) {
  if (!validPinLength(length) || !pinJobs_ || maintenance_.load()) return false;
  const uint32_t deadline = millis() + 60000;
  portENTER_CRITICAL(&latch_);
  const bool started = !pinSetup_.active();
  if (started) {
    ++pinSetupGeneration_;
    clearPinSetupDigits();
    pinSetup_ = {PinSetupPhase::Entry, length, 0};
    pinSetupUntil_ = deadline;
  }
  portEXIT_CRITICAL(&latch_);
  return started;
}
void DoorController::cancelPinSetup() {
  portENTER_CRITICAL(&latch_);
  clearPinSetupDigits();
  pinSetup_ = {};
  portEXIT_CRITICAL(&latch_);
}
PinSetupStatus DoorController::pinSetupStatus() {
  portENTER_CRITICAL(&latch_);
  const PinSetupStatus state = pinSetup_;
  portEXIT_CRITICAL(&latch_);
  return state;
}
void DoorController::queuePinSetup() {
  if (!pinJobs_ || maintenance_.load()) return;
  PinJob job{};
  portENTER_CRITICAL(&latch_);
  const bool ready = pinSetup_.phase == PinSetupPhase::Ready;
  if (ready) {
    memcpy(job.value, setupPin_, sizeof(setupPin_));
    job.generation = pinSetupGeneration_;
    job.operation = PinOperation::Setup;
  }
  portEXIT_CRITICAL(&latch_);
  if (!ready) return;
  if (xQueueSend(pinJobs_, &job, 0) == pdTRUE) {
    portENTER_CRITICAL(&latch_);
    if (pinSetup_.phase == PinSetupPhase::Ready && pinSetupGeneration_ == job.generation) {
      clearPinSetupDigits();
      pinSetup_.phase = PinSetupPhase::Saving;
    }
    portEXIT_CRITICAL(&latch_);
  }
  mbedtls_platform_zeroize(&job, sizeof(job));
}
bool DoorController::takePinSetupResult(Secret& secret, uint8_t& length) {
  PinSetupResult result;
  if (!pinSetupResults_ || xQueueReceive(pinSetupResults_, &result, 0) != pdTRUE) return false;
  const uint32_t now = millis();
  portENTER_CRITICAL(&latch_);
  const bool current = !maintenance_.load() && pinSetup_.phase == PinSetupPhase::Saving &&
                       result.generation == pinSetupGeneration_ &&
                       static_cast<int32_t>(now - pinSetupUntil_) < 0;
  portEXIT_CRITICAL(&latch_);
  if (current) {
    secret = result.secret;
    length = result.length;
  }
  mbedtls_platform_zeroize(&result, sizeof(result));
  return current;
}
void DoorController::finishPinSetup(bool saved) {
  portENTER_CRITICAL(&latch_);
  pinSetup_.phase = saved ? PinSetupPhase::Saved : PinSetupPhase::Failed;
  portEXIT_CRITICAL(&latch_);
}
bool DoorController::takeLearnedPinLength(uint32_t& generation, uint8_t& length) {
  portENTER_CRITICAL(&latch_);
  generation = learnedPinGeneration_;
  length = learnedPinLength_;
  learnedPinLength_ = 0;
  portEXIT_CRITICAL(&latch_);
  return length != 0;
}
bool DoorController::processPinSetupKey(char key, uint32_t now) {
  portENTER_CRITICAL(&latch_);
  auto& phase = pinSetup_.phase;
  const bool wasActive = pinSetup_.active();
  if (wasActive && maintenance_.load()) {
    clearPinSetupDigits();
    phase = PinSetupPhase::Expired;
  } else if ((phase == PinSetupPhase::Ready || phase == PinSetupPhase::Saving) &&
             static_cast<int32_t>(now - pinSetupUntil_) >= 0) {
    clearPinSetupDigits();
    phase = PinSetupPhase::Failed;
  } else if (phase == PinSetupPhase::Entry || phase == PinSetupPhase::Confirm || phase == PinSetupPhase::Mismatch) {
    if (static_cast<int32_t>(now - pinSetupUntil_) >= 0) {
      clearPinSetupDigits();
      phase = PinSetupPhase::Expired;
    } else if (isKeypadSymbol(key)) {
      if (phase == PinSetupPhase::Mismatch) phase = PinSetupPhase::Entry;
      setupPin_[pinSetup_.entered++] = key;
      if (pinSetup_.entered == pinSetup_.length) {
        if (phase == PinSetupPhase::Entry) {
          memcpy(firstPin_, setupPin_, sizeof(firstPin_));
          mbedtls_platform_zeroize(setupPin_, sizeof(setupPin_));
          pinSetup_.entered = 0;
          phase = PinSetupPhase::Confirm;
        } else if (memcmp(firstPin_, setupPin_, pinSetup_.length) == 0) {
          mbedtls_platform_zeroize(firstPin_, sizeof(firstPin_));
          pinSetupUntil_ = now + 30000;
          phase = PinSetupPhase::Ready;
        } else {
          clearPinSetupDigits();
          phase = PinSetupPhase::Mismatch;
        }
      }
    }
  }
  portEXIT_CRITICAL(&latch_);
  return wasActive;
}
void DoorController::processKey() {
  const uint32_t now = millis();
  if (pinSize_ && now - lastKey_ >= 12000) clearPin();
  const char key = keypad.getKey();
  if (key) {
    keyBeeping_ = true;
    keyBeepAt_ = now;
  }
  const bool configuring = processPinSetupKey(key, now);
  if ((configuring || maintenance_.load()) && pinSize_) clearPin();
  PinResult result;
  if (pinPending_ && xQueueReceive(pinResults_, &result, 0) == pdTRUE) {
    pinPending_ = false;
    const Settings config = storage.settings();
    if (!configuring && result.generation == config.pinGeneration) {
      if (result.verified) {
        failures_ = 0;
        if (!config.pinLength && validPinLength(result.length)) {
          portENTER_CRITICAL(&latch_);
          learnedPinGeneration_ = result.generation;
          learnedPinLength_ = result.length;
          portEXIT_CRITICAL(&latch_);
        }
        unlock(Method::Keypad, "Keypad PIN");
      } else if (++failures_ >= config.pinAttempts) {
        failures_ = 0;
        blockedAt_ = now + static_cast<uint32_t>(config.lockoutSeconds) * 1000;
        if (!blockedAt_) ++blockedAt_;
        deny(Method::Keypad, EventType::Lockout, "Keypad PIN");
      } else {
        deny(Method::Keypad, EventType::Denied, "Keypad PIN");
      }
    }
  }
  if (blockedAt_ && !remaining(blockedAt_, now)) blockedAt_ = 0;
  if ((!key && !pinReady_) || configuring || pinPending_ || maintenance_.load()) return;
  const Settings config = storage.settings();
  if (config.pinGeneration != currentGeneration_) {
    currentGeneration_ = config.pinGeneration;
    blockedAt_ = 0;
    failures_ = 0;
    clearPin();
  }
  if (blockedAt_ || !config.pin.set || !pinJobs_) {
    if (pinReady_) clearPin();
    return;
  }
  if (!pinReady_ && key) {
    lastKey_ = now;
    const bool legacy = !config.pinLength;
    if (legacy ? key >= '0' && key <= '9' : isKeypadSymbol(key)) {
      if (pinSize_ < sizeof(pin_) - 1) pin_[pinSize_++] = key;
      else pinOverflow_ = true;
      pinReady_ = config.pinLength && pinSize_ == config.pinLength;
    } else if (legacy && key == '*') {
      pinReady_ = pinSize_ || pinOverflow_;
    } else if (legacy && key == '#') {
      clearPin();
    }
  }
  if (!pinReady_) return;
  PinJob job{};
  if (!pinOverflow_) memcpy(job.value, pin_, pinSize_);
  job.secret = config.pin;
  job.generation = config.pinGeneration;
  pinPending_ = xQueueSend(pinJobs_, &job, 0) == pdTRUE;
  mbedtls_platform_zeroize(&job, sizeof(job));
  // Keep the complete PIN for the next tick if the worker queue was briefly full.
  if (pinPending_) clearPin();
}
void DoorController::tick() {
  const uint32_t now = millis();
  if (!locked_ && !remaining(lockAt_, now)) lock(Method::System, false);
  bool open = false;
  if (webCommands_ && xQueueReceive(webCommands_, &open, 0) == pdTRUE) {
    if (open) unlock(Method::Web, "Administrator");
    else lock(Method::Web, true);
  }
  processKey();
  processCard();
  updateFeedback(millis());
  const uint32_t finished = millis();
  const DoorStatus snapshot{locked_, servoAttached_, rfidDetected_, pinReady_ || pinPending_,
                           remaining(lockAt_, finished), remaining(blockedAt_, finished)};
  portENTER_CRITICAL(&latch_);
  reported_ = snapshot;
  portEXIT_CRITICAL(&latch_);
}
}
