#include "App.h"
#include "core/Storage.h"
#include "core/WiFiManager.h"
#include "core/Web.h"
#include "hardware/DoorController.h"
#include "services/AccessLogger.h"
#include "services/Telegram.h"

namespace zdl {
namespace {
void serve(void* password_wifi_board) {
  network.begin(static_cast<const char*>(password_wifi_board));
  startWeb();
  for (;;) {
    tickWeb();
    vTaskDelay(1);
  }
}
}
void start(const char* password_wifi_board) {
  Serial.begin(115200);
  door.begin();
  WiFi.mode(WIFI_STA);
  if (!storage.begin()) Serial.println("ZDL storage unavailable: check the zdl_nvs partition");
  history.begin();
  telegram.begin();
  history.record(Method::System, EventType::Boot, Result::Info, "Startup");
  // The read-only password literal from the sketch has static lifetime.
  if (xTaskCreatePinnedToCore(serve, "zdl-http", 14336, const_cast<char*>(password_wifi_board), 1, nullptr, 0) != pdPASS) {
    Serial.println("HTTP task unavailable");
  }
}
void tick() {
  door.tick();
  vTaskDelay(pdMS_TO_TICKS(3) ? pdMS_TO_TICKS(3) : 1);
}
}
