// ZhipTech Smart Door Lock V2. Arduino CLI entry point.
#include "src/App.h"
#include "src/PinConfig.h"

#include "ZhipTechSecrets.h"
static_assert(sizeof(password_wifi_board) >= 9 && sizeof(password_wifi_board) <= 64,
              "Board Wi-Fi password must contain 8 to 63 characters");

void setup() {
  zdl::start(password_wifi_board);

  digitalWrite(zdl::BUZZER_PIN, HIGH);
  delay(100);
  digitalWrite(zdl::BUZZER_PIN, LOW);
}
void loop() { zdl::tick(); }
