#include "Web.h"
#include "Ota.h"
#include "Security.h"
#include "Storage.h"
#include "WiFiManager.h"
#include "../generated/WebAssets.h"
#include "../hardware/DoorController.h"
#include "../services/AccessLogger.h"
#include "../services/Telegram.h"
#include <ArduinoJson.h>
#include <WebServer.h>
#include <time.h>

namespace zdl {
namespace {
WebServer server(80);
Security security;
Ota ota;
uint32_t restartAt = 0;
bool resetting = false;

void headers(const char* cacheControl = "no-store") {
  server.sendHeader("Cache-Control", cacheControl);
  server.sendHeader("X-Content-Type-Options", "nosniff");
  server.sendHeader("X-Frame-Options", "DENY");
  server.sendHeader("Referrer-Policy", "no-referrer");
  server.sendHeader("Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; "
    "connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'");
}
void sendJson(int code, const JsonDocument& document) {
  headers();
  String payload;
  if (!payload.reserve(measureJson(document) + 1)) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"memory\"}");
    return;
  }
  serializeJson(document, payload);
  server.send(code, "application/json; charset=utf-8", payload);
}
void respond(int code, const char* error = nullptr) {
  JsonDocument response;
  response["ok"] = !error;
  if (error) response["error"] = error;
  sendJson(code, response);
}
bool localHost() {
  const String host = server.hostHeader();
  const String ip = server.client().localIP().toString();
  return host == ip || host == ip + ":80";
}
bool apClient() { return network.fromAp(server.client().localIP()); }
bool authenticated(bool mutation = false) {
  if (!localHost() || !network.localPeer(server.client().localIP(), server.client().remoteIP())) {
    respond(403, "local_network_required");
    return false;
  }
  if (!security.authorize(server, false)) {
    respond(401, "authentication_required");
    return false;
  }
  if (mutation && !security.authorize(server, true)) {
    respond(403, "invalid_origin_or_csrf");
    return false;
  }
  if (restartAt && mutation) {
    respond(409, "restarting");
    return false;
  }
  return true;
}
bool jsonRequest(JsonDocument& body) {
  if (!server.header("Content-Type").startsWith("application/json")) {
    respond(415, "expected_json");
    return false;
  }
  const String raw = server.arg("plain");
  if (raw.length() > 2048) {
    respond(413, "request_too_large");
    return false;
  }
  if (deserializeJson(body, raw, DeserializationOption::NestingLimit(4)) || !body.is<JsonObject>()) {
    respond(400, "invalid_json");
    return false;
  }
  return true;
}
bool readText(JsonVariantConst value, String& output, size_t maximum, bool allowEmpty = false) {
  if (!value.is<const char*>()) return false;
  const JsonString json = value.as<JsonString>();
  if (json.size() > maximum || (!allowEmpty && json.size() == 0) || strlen(json.c_str()) != json.size()) {
    return false;
  }
  output = value.as<String>();
  for (unsigned char c : output) if (c < 32 || c == 127) return false;
  return true;
}
bool confirmed(JsonVariantConst value) { return value.is<bool>() && value.as<bool>(); }
bool updateSettings(const Settings& next) {
  if (!storage.saveSettings(next)) {
    respond(503, "storage_failed");
    return false;
  }
  return true;
}
void sessionInfo() {
  if (!localHost() || !network.localPeer(server.client().localIP(), server.client().remoteIP()))
    return respond(403, "local_network_required");
  if (server.header("Sec-Fetch-Site") == "cross-site" ||
      (server.hasHeader("Origin") && !Security::sameOrigin(server)))
    return respond(403, "invalid_origin_or_csrf");
  if (!storage.ready()) return respond(503, "storage_failed");
  if (!security.authorize(server, false)) security.openSession(server);
  JsonDocument result;
  result["authenticated"] = true;
  result["viaAp"] = apClient();
  result["storageReady"] = true;
  result["demo"] = false;
  result["clockNeedsSync"] = !history.wallTime();
  result["csrf"] = security.csrf();
  sendJson(200, result);
}
void syncBrowserClock() {
  JsonDocument body;
  if (!authenticated(true) || !jsonRequest(body)) return;
  if (!body["timestamp"].is<uint32_t>() || !history.seedBrowserClock(body["timestamp"].as<uint32_t>())) {
    return respond(422, "invalid_time");
  }
  respond(200);
}
void eventJson(const Event& event, JsonObject output) {
  output["id"] = event.id;
  if (event.timestamp) output["timestamp"] = event.timestamp;
  else output["timestamp"] = nullptr;
  output["uptime"] = event.uptime;
  output["method"] = methodName(event.method);
  output["actor"] = event.actor;
  output["result"] = resultName(event.result);
  output["type"] = eventName(event.type);
}
void systemJson(JsonObject output) {
  output["version"] = VERSION;
  output["uptime"] = uptimeSeconds();
  output["heap"] = ESP.getFreeHeap();
  output["minimumHeap"] = ESP.getMinFreeHeap();
  output["synced"] = history.wallTime() != 0;
  output["timeSource"] = history.clockSource();
  output["nvs"] = storage.ready();
  output["historyPersistent"] = history.persistent();
  output["historyDropped"] = history.lost();
  output["otaCapacity"] = ota.capacity();
}
void doorStatus() {
  if (!authenticated()) return;
  const DoorStatus lock = door.status();
  const Settings config = storage.settings();
  JsonDocument result;
  JsonObject mechanism = result["door"].to<JsonObject>();
  mechanism["locked"] = lock.commandedLocked;
  mechanism["servo"] = lock.servoAttached;
  mechanism["rfid"] = lock.rfidDetected;
  mechanism["remainingMs"] = lock.countdownMs;
  mechanism["lockoutMs"] = lock.lockoutMs;
  mechanism["pinChecking"] = lock.pinChecking;
  result["autoLock"] = config.autoLock;
  result["keypad"] = config.pin.set;
  result["pinLength"] = config.pinLength;
  Card cards[MAX_CARDS];
  storage.snapshotCards(cards);
  size_t count = 0;
  for (const Card& card : cards) if (card.uid[0]) ++count;
  result["cards"] = count;
  result["telegram"] = telegram.status();
  systemJson(result["system"].to<JsonObject>());
  network.wifiStatus(result["wifi"].to<JsonObject>());
  JsonArray recent = result["recent"].to<JsonArray>();
  unsigned granted = 0, denied = 0, unknown = 0;
  constexpr int64_t bangkok = 7 * 3600;
  const int64_t today = (history.wallTime() + bangkok) / 86400;
  for (size_t i = 0; i < history.size(); ++i) {
    const Event& event = history.newest(i);
    if (i < 5) eventJson(event, recent.add<JsonObject>());
    if (event.result == Result::Info) continue;
    if (!event.timestamp) ++unknown;
    else if ((event.timestamp + bangkok) / 86400 == today) {
      if (event.result == Result::Allowed) ++granted;
      else ++denied;
    }
  }
  JsonObject stats = result["stats"].to<JsonObject>();
  stats["allowed"] = granted;
  stats["denied"] = denied;
  stats["unknownTime"] = unknown;
  sendJson(200, result);
}
void controlDoor(bool unlock) {
  if (!authenticated(true)) return;
  if (!door.webCommand(unlock)) return respond(409, "door_unavailable");
  respond(202);
}
void listCards() {
  if (!authenticated()) return;
  Card cards[MAX_CARDS];
  storage.snapshotCards(cards);
  JsonDocument response;
  response["capacity"] = MAX_CARDS;
  response["enrollmentMs"] = door.enrollmentRemaining();
  response["uid"] = door.enrolledUid();
  JsonArray entries = response["cards"].to<JsonArray>();
  for (const Card& card : cards) if (card.uid[0]) {
    JsonObject entry = entries.add<JsonObject>();
    entry["id"] = card.uid;
    entry["name"] = card.name;
    entry["enabled"] = card.enabled;
  }
  sendJson(200, response);
}
void enroll() {
  if (!authenticated(true)) return;
  if (!door.status().rfidDetected) return respond(409, "rfid_unavailable");
  door.startEnrollment();
  respond(202);
}
void changeCard(String id, bool create, bool remove) {
  if (!authenticated(true)) return;
  Card cards[MAX_CARDS];
  storage.snapshotCards(cards);
  JsonDocument body;
  if (!remove && !jsonRequest(body)) return;
  String name;
  if (!remove) {
    if (!readText(body["name"], name, 64) || !body["enabled"].is<bool>()) return respond(422, "invalid_card");
    name.trim();
    if (name.isEmpty()) return respond(422, "invalid_card");
  }
  if (create) {
    if (!readText(body["id"], id, 20) || id != door.enrolledUid()) {
      return respond(409, "scan_required");
    }
  }
  Card* found = nullptr;
  Card* vacant = nullptr;
  for (Card& card : cards) {
    if (!card.uid[0]) {
      if (!vacant) vacant = &card;
    } else if (id == card.uid) {
      found = &card;
    }
  }
  if (create && found) return respond(409, "duplicate_card");
  if (create && !vacant) return respond(409, "card_capacity");
  if (!create && !found) return respond(404, "card_not_found");
  Card& target = create ? *vacant : *found;
  if (remove) target = Card{};
  else {
    strlcpy(target.uid, id.c_str(), sizeof(target.uid));
    strlcpy(target.name, name.c_str(), sizeof(target.name));
    target.enabled = body["enabled"].as<bool>();
  }
  if (!storage.saveCards(cards)) return respond(503, "storage_failed");
  if (create) door.cancelEnrollment();
  history.record(Method::Web, EventType::Configuration, Result::Info, remove ? "Card removed" : "Card settings");
  respond(create ? 201 : 200);
}
void configurePin() {
  JsonDocument body;
  if (!authenticated(true) || !jsonRequest(body)) return;
  Settings next = storage.settings();
  if (!body["attempts"].is<int>() || !body["lockoutSeconds"].is<int>()) return respond(422, "invalid_limits");
  const int attempts = body["attempts"];
  const int lockout = body["lockoutSeconds"];
  if (attempts < 3 || attempts > 10 || lockout < 15 || lockout > 900) return respond(422, "invalid_limits");
  String pin;
  if (!body["pin"].isNull() && !readText(body["pin"], pin, 12, true)) return respond(422, "invalid_pin");
  if (!pin.isEmpty()) {
    String confirm;
    if (!Security::validPin(pin)) return respond(422, "invalid_pin");
    if (!readText(body["confirm"], confirm, 12) || pin != confirm) return respond(422, "pin_mismatch");
    if (!Security::makeSecret(pin.c_str(), next.pin)) return respond(503, "crypto_failed");
    next.pinLength = pin.length();
  }
  next.pinAttempts = attempts;
  next.lockoutSeconds = lockout;
  ++next.pinGeneration;
  if (!updateSettings(next)) return;
  if (!pin.isEmpty()) door.cancelPinSetup();
  history.record(Method::Web, EventType::Configuration, Result::Info, "Keypad settings");
  respond(200);
}
const char* pinSetupName(PinSetupPhase phase) {
  switch (phase) {
    case PinSetupPhase::Entry: return "entry";
    case PinSetupPhase::Confirm: return "confirm";
    case PinSetupPhase::Mismatch: return "mismatch";
    case PinSetupPhase::Ready:
    case PinSetupPhase::Saving: return "saving";
    case PinSetupPhase::Saved: return "saved";
    case PinSetupPhase::Failed: return "failed";
    case PinSetupPhase::Expired: return "expired";
    default: return "idle";
  }
}
void pinSetupResponse() {
  const auto status = door.pinSetupStatus();
  JsonDocument result;
  result["phase"] = pinSetupName(status.phase);
  result["length"] = status.length;
  result["entered"] = status.entered;
  result["active"] = status.active();
  sendJson(200, result);
}
void startPinSetup() {
  JsonDocument body;
  if (!authenticated(true) || !jsonRequest(body)) return;
  if (!body["length"].is<uint8_t>() || !validPinLength(body["length"].as<uint8_t>())) {
    return respond(422, "invalid_pin_length");
  }
  if (!door.startPinSetup(body["length"].as<uint8_t>())) return respond(409, "pin_setup_unavailable");
  pinSetupResponse();
}
void commitKeypadChanges() {
  // Keep NVS writes on the same task as HTTP and Wi-Fi configuration.
  door.queuePinSetup();
  Secret pin;
  uint8_t length;
  if (door.takePinSetupResult(pin, length)) {
    Settings next = storage.settings();
    next.pin = pin;
    next.pinLength = length;
    ++next.pinGeneration;
    const bool saved = pin.set && storage.saveSettings(next);
    door.finishPinSetup(saved);
    if (saved) history.record(Method::Keypad, EventType::Configuration, Result::Info, "Keypad settings");
  }
  uint32_t generation;
  if (door.takeLearnedPinLength(generation, length)) {
    Settings next = storage.settings();
    if (next.pin.set && !next.pinLength && next.pinGeneration == generation) {
      next.pinLength = length;
      ++next.pinGeneration;
      storage.saveSettings(next);
    }
  }
}
String csvValue(const char* value) {
  const char* start = value;
  while (*start == ' ') ++start;
  String encoded = "\"";
  if (*start && strchr("=+-@", *start)) encoded += '\'';
  for (const char* p = value; *p; ++p) {
    if (*p == '"') encoded += '"';
    if (static_cast<unsigned char>(*p) >= 32 && *p != 127) encoded += *p;
  }
  encoded += '"';
  return encoded;
}
bool historyMatches(const Event& event, const String& method, const String& result, const String& type, const String& query) {
  if ((!method.isEmpty() && method != methodName(event.method)) ||
      (!result.isEmpty() && result != resultName(event.result)) ||
      (!type.isEmpty() && type != eventName(event.type))) return false;
  if (query.isEmpty()) return true;
  String actor = event.actor;
  actor.toLowerCase();
  return actor.indexOf(query) >= 0 || String(event.id) == query;
}
void accessHistory(bool exportCsv) {
  if (!authenticated()) return;
  String query = server.arg("q");
  query.trim();
  query.toLowerCase();
  if (query.length() > 96) return respond(422, "query_too_long");
  const String method = server.arg("method"), result = server.arg("result"), type = server.arg("type");
  if ((!method.isEmpty() && method != "rfid" && method != "keypad" && method != "web" && method != "system") ||
      (!result.isEmpty() && result != "allowed" && result != "denied" && result != "info") ||
      (!type.isEmpty() && type != "unlock" && type != "lock" && type != "denied" && type != "lockout" &&
       type != "update" && type != "boot" && type != "configuration")) return respond(422, "invalid_filter");
  int page = 1;
  if (server.hasArg("page")) {
    const String raw = server.arg("page");
    if (raw.isEmpty() || raw.length() > 2) return respond(422, "invalid_page");
    for (char c : raw) if (c < '0' || c > '9') return respond(422, "invalid_page");
    page = raw.toInt();
    if (page < 1 || page > 12) return respond(422, "invalid_page");
  }
  constexpr unsigned pageSize = 10;
  JsonDocument response;
  JsonArray entries = response["events"].to<JsonArray>();
  String csv;
  if (exportCsv) {
    if (!csv.reserve(16384)) return respond(503, "memory");
    csv = "\xEF\xBB\xBFid,timestamp_utc,uptime_seconds,method,actor,result,type\r\n";
  }
  size_t matching = 0;
  for (size_t i = 0; i < history.size(); ++i) {
    const Event& event = history.newest(i);
    if (!historyMatches(event, method, result, type, query)) continue;
    if (exportCsv) {
      char date[27]{};
      if (event.timestamp) {
        const time_t unixTime = event.timestamp;
        struct tm utc;
        if (gmtime_r(&unixTime, &utc)) strftime(date, sizeof(date), "%Y-%m-%dT%H:%M:%SZ", &utc);
      }
      csv += String(event.id) + ',' + date + ',' + event.uptime + ',' +
             methodName(event.method) + ',' + csvValue(event.actor) + ',' +
             resultName(event.result) + ',' + eventName(event.type) + "\r\n";
    } else if (matching >= static_cast<size_t>(page - 1) * pageSize && entries.size() < pageSize) {
      eventJson(event, entries.add<JsonObject>());
    }
    ++matching;
  }
  if (exportCsv) {
    headers();
    server.sendHeader("Content-Disposition", "attachment; filename=\"zhiptech-access-history.csv\"");
    server.send(200, "text/csv; charset=utf-8", csv);
    return;
  }
  response["total"] = matching;
  response["page"] = page;
  response["pageSize"] = pageSize;
  response["synced"] = history.wallTime() != 0;
  sendJson(200, response);
}
bool validWifiPassword(const String& password) {
  if (password.isEmpty() || (password.length() >= 8 && password.length() <= 63)) return true;
  if (password.length() != 64) return false;
  for (char c : password) if (!isxdigit(static_cast<unsigned char>(c))) return false;
  return true;
}
void wifiConnect() {
  JsonDocument body;
  if (!authenticated(true) || !jsonRequest(body)) return;
  String ssid, password;
  if (!readText(body["ssid"], ssid, 32) || !readText(body["password"], password, 64, true) ||
      !validWifiPassword(password)) return respond(422, "invalid_wifi_credentials");
  if (!network.requestConnection(ssid.c_str(), password.c_str())) return respond(409, "wifi_connecting");
  respond(202);
}
bool tokenFormat(const String& token) {
  const int separator = token.indexOf(':');
  if (separator < 4 || token.length() < static_cast<unsigned>(separator + 21)) return false;
  for (unsigned i = 0; i < token.length(); ++i) {
    const unsigned char c = token[i];
    if (static_cast<int>(i) < separator && !isdigit(c)) return false;
    if (static_cast<int>(i) > separator && !isalnum(c) && c != '-' && c != '_') return false;
  }
  return true;
}
bool chatFormat(const String& chat) {
  if (chat.isEmpty()) return true;
  const unsigned start = chat[0] == '-' ? 1 : 0;
  if (start == chat.length()) return false;
  for (unsigned i = start; i < chat.length(); ++i) if (chat[i] < '0' || chat[i] > '9') return false;
  return true;
}
void getConfig() {
  if (!authenticated()) return;
  const Settings settings = storage.settings();
  JsonDocument response;
  response["autoLock"] = settings.autoLock;
  response["pinSet"] = settings.pin.set;
  response["pinLength"] = settings.pinLength;
  response["attempts"] = settings.pinAttempts;
  response["lockoutSeconds"] = settings.lockoutSeconds;
  response["telegramEnabled"] = settings.telegramEnabled;
  response["telegramTokenSet"] = settings.botToken[0] != '\0';
  response["adminChat"] = settings.adminChat;
  response["customerChat"] = settings.customerChat;
  response["telegram"] = telegram.status();
  network.wifiStatus(response["wifi"].to<JsonObject>());
  sendJson(200, response);
}
void setConfig() {
  JsonDocument body;
  if (!authenticated(true) || !jsonRequest(body)) return;
  Settings next = storage.settings();
  const String group = body["group"] | "";
  if (group == "lock") {
    const int seconds = body["autoLock"] | 0;
    if (!body["autoLock"].is<int>() || seconds < 1 || seconds > 120) return respond(422, "invalid_auto_lock");
    next.autoLock = seconds;
  } else if (group == "telegram") {
    String token, admin, customer;
    if (!body["enabled"].is<bool>() || !readText(body["token"], token, 95, true) ||
        !readText(body["adminChat"], admin, 23, true) || !readText(body["customerChat"], customer, 23, true) ||
        (!token.isEmpty() && !tokenFormat(token)) || !chatFormat(admin) || !chatFormat(customer)) {
      return respond(422, "invalid_telegram");
    }
    if (confirmed(body["clearToken"]) || !token.isEmpty()) {
      memset(next.botToken, 0, sizeof(next.botToken));
      if (!confirmed(body["clearToken"])) strlcpy(next.botToken, token.c_str(), sizeof(next.botToken));
    }
    next.telegramEnabled = body["enabled"].as<bool>();
    if (next.telegramEnabled && (!next.botToken[0] || admin.isEmpty())) return respond(422, "invalid_telegram");
    strlcpy(next.adminChat, admin.c_str(), sizeof(next.adminChat));
    strlcpy(next.customerChat, customer.c_str(), sizeof(next.customerChat));
  } else {
    return respond(422, "invalid_settings_group");
  }
  if (!updateSettings(next)) return;
  history.record(Method::Web, EventType::Configuration, Result::Info, "System settings");
  respond(200);
}
void restart(bool factory) {
  JsonDocument body;
  if (!authenticated(true) || !jsonRequest(body)) return;
  if (!confirmed(body["confirm"])) return respond(422, "confirmation_required");
  if (factory && !apClient()) return respond(403, "ap_required");
  if (!door.enterMaintenance()) return respond(409, "lock_before_update");
  if (factory) {
    if (!storage.reset()) {
      door.leaveMaintenance();
      return respond(503, "storage_failed");
    }
    resetting = true;
    security.revokeAll();
  }
  restartAt = millis() + 1700;
  respond(202);
}
void staticAsset(const WebAsset& asset, bool cacheable = true) {
  headers(cacheable ? "no-cache" : "no-store");
  if (cacheable) server.sendHeader("ETag", asset.etag);
  if (asset.gzip) server.sendHeader("Content-Encoding", "gzip");
  if (cacheable && server.header("If-None-Match") == asset.etag) {
    server.setContentLength(asset.size);
    server.send(304, asset.mime, "");
    return;
  }
  server.send_P(200, asset.mime, reinterpret_cast<const char*>(asset.data), asset.size);
}
void redirect(const String& url) {
  headers();
  server.sendHeader("Location", url);
  server.send(302, "text/plain", "");
}
void page(const char* path) {
  if (!localHost()) {
    if (apClient()) redirect(String("http://") + WiFi.softAPIP().toString() + '/');
    else respond(403, "invalid_host");
    return;
  }
  if (!network.localPeer(server.client().localIP(), server.client().remoteIP()))
    return respond(403, "local_network_required");
  if (strcmp(path, "/login") == 0) return redirect("/app");
  staticAsset(WEB_ASSETS[0], false);
}
}

void startWeb() {
  const char* requestHeaders[] = {"Cookie", "Origin", "X-CSRF-Token", "Content-Type", "Sec-Fetch-Site", "If-None-Match"};
  server.collectHeaders(requestHeaders, sizeof(requestHeaders) / sizeof(requestHeaders[0]));
  for (const char* path : {"/", "/connecting", "/login", "/app", "/cards", "/keypad",
                          "/history", "/settings", "/update", "/about"}) {
    server.on(path, HTTP_GET, [path]() { page(path); });
  }
  for (size_t i = 1; i < WEB_ASSET_COUNT; ++i) {
    server.on(WEB_ASSETS[i].path, HTTP_GET, [i]() { staticAsset(WEB_ASSETS[i]); });
  }
  server.on("/api/auth/session", HTTP_GET, sessionInfo);
  server.on("/api/time", HTTP_POST, syncBrowserClock);
  server.on("/api/status", HTTP_GET, doorStatus);
  server.on("/api/system", HTTP_GET, []() {
    if (!authenticated()) return;
    JsonDocument output;
    systemJson(output.to<JsonObject>());
    network.wifiStatus(output["wifi"].to<JsonObject>());
    sendJson(200, output);
  });
  server.on("/api/door/lock", HTTP_POST, []() { controlDoor(false); });
  server.on("/api/door/unlock", HTTP_POST, []() { controlDoor(true); });
  server.on("/api/cards", HTTP_GET, listCards);
  server.on("/api/cards", HTTP_POST, []() { changeCard("", true, false); });
  server.on("/api/cards/enroll", HTTP_POST, enroll);
  server.on("/api/cards/enroll", HTTP_DELETE, []() {
    if (authenticated(true)) { door.cancelEnrollment(); respond(200); }
  });
  server.on("/api/keypad", HTTP_PUT, configurePin);
  server.on("/api/keypad/setup", HTTP_GET, []() { if (authenticated()) pinSetupResponse(); });
  server.on("/api/keypad/setup", HTTP_POST, startPinSetup);
  server.on("/api/keypad/setup", HTTP_DELETE, []() {
    if (authenticated(true)) { door.cancelPinSetup(); pinSetupResponse(); }
  });
  server.on("/api/history", HTTP_GET, []() { accessHistory(false); });
  server.on("/api/history/export", HTTP_GET, []() { accessHistory(true); });
  server.on("/api/history", HTTP_DELETE, []() {
    if (authenticated(true)) {
      if (history.clear()) respond(200);
      else respond(503, "storage_failed");
    }
  });
  server.on("/api/config", HTTP_GET, getConfig);
  server.on("/api/config", HTTP_PUT, setConfig);
  server.on("/api/wifi/status", HTTP_GET, []() {
    if (!authenticated()) return;
    JsonDocument output;
    network.wifiStatus(output.to<JsonObject>());
    sendJson(200, output);
  });
  server.on("/api/wifi/scan", HTTP_GET, []() {
    if (!authenticated()) return;
    JsonDocument output;
    network.scanStatus(output.to<JsonObject>());
    sendJson(200, output);
  });
  server.on("/api/wifi/connect", HTTP_POST, wifiConnect);
  server.on("/api/wifi/offline", HTTP_POST, []() {
    if (!authenticated(true)) return;
    if (!apClient()) return respond(403, "ap_required");
    if (!network.useApOnly()) return respond(503, "storage_failed");
    respond(200);
  });
  server.on("/api/telegram/test", HTTP_POST, []() {
    if (!authenticated(true)) return;
    if (!storage.settings().telegramEnabled) return respond(409, "telegram_disabled");
    if (!telegram.test()) return respond(429, "telegram_busy");
    respond(202);
  });
  server.on("/api/system/restart", HTTP_POST, []() { restart(false); });
  server.on("/api/system/factory-reset", HTTP_POST, []() { restart(true); });
  server.on("/api/firmware/update", HTTP_POST, []() {
    if (!authenticated(true)) { ota.cancel(); return; }
    if (!ota.commit()) return respond(ota.status(), ota.error());
    restartAt = millis() + 6500;
    history.record(Method::Web, EventType::Update, Result::Info, "Firmware update");
    JsonDocument result;
    result["ok"] = true;
    result["version"] = ota.version();
    result["restartSeconds"] = 6;
    sendJson(200, result);
  }, []() {
    ota.handle(server.upload(), localHost() && !restartAt &&
      network.localPeer(server.client().localIP(), server.client().remoteIP()) && security.authorize(server, true));
  });
  server.onNotFound([]() {
    const String path = server.uri();
    if (path.startsWith("/api/cards/") && (server.method() == HTTP_PUT || server.method() == HTTP_DELETE)) {
      changeCard(path.substring(11), false, server.method() == HTTP_DELETE);
    } else if (path.startsWith("/api/")) {
      respond(404, "endpoint_not_found");
    } else if (apClient() && server.method() == HTTP_GET) {
      redirect(String("http://") + WiFi.softAPIP().toString() + '/');
    } else respond(404, "page_not_found");
  });
  server.begin();
}
void tickWeb() {
  if (restartAt && static_cast<int32_t>(millis() - restartAt) >= 0) ESP.restart();
  if (!resetting) history.tick(restartAt != 0);
  if (restartAt) return;
  network.tick();
  server.handleClient();
  if (!restartAt) commitKeypadChanges();
}
}
