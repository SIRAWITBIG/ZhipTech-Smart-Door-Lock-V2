#pragma once
#include "../Config.h"
#include <WebServer.h>

namespace zdl {
class Security {
 public:
  static void randomHex(char* output, size_t size);
  static bool makeSecret(const char* input, Secret& target);
  static bool verifySecret(const char* input, const Secret& target);
  static bool validPin(const String& pin);
  static bool sameOrigin(WebServer& server);
  bool authorize(WebServer& server, bool mutation);
  void openSession(WebServer& server);
  void revokeAll();
  const char* csrf() const { return active_ ? active_->csrf : ""; }

 private:
  struct Session {
    char token[49]{};
    char csrf[49]{};
    uint64_t expires = 0;
  };
  Session sessions_[4];
  Session* active_ = nullptr;
};
}
