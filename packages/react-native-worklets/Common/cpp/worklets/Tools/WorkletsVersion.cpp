#include <worklets/Tools/MainLogger.h>
#include <worklets/Tools/VersionUtils.h>
#include <worklets/Tools/WorkletsVersion.h>

#include <memory>
#include <string>

#ifdef WORKLETS_VERSION
#define STRINGIZE(x) #x
#define STRINGIZE2(x) STRINGIZE(x)
#define WORKLETS_VERSION_STRING STRINGIZE2(WORKLETS_VERSION)
#endif // WORKLETS_VERSION

using namespace facebook;

namespace worklets {

std::string getWorkletsCppVersion() {
  return std::string(WORKLETS_VERSION_STRING);
}

void injectWorkletsCppVersion(jsi::Runtime &mainRuntime) {
  auto version = getWorkletsCppVersion();
  mainRuntime.global().setProperty(
      mainRuntime, "__WORKLETS_VERSION_CPP", jsi::String::createFromUtf8(mainRuntime, version));
  mainRuntime.global().setProperty(
      mainRuntime, "_WORKLETS_VERSION_CPP", jsi::String::createFromUtf8(mainRuntime, version));
}

#ifndef NDEBUG
void checkJSVersion(jsi::Runtime &mainRuntime, const std::shared_ptr<worklets::MainLogger> &mainLogger) {
  auto cppVersion = getWorkletsCppVersion();
  auto jsVersionValue = mainRuntime.global().getProperty(mainRuntime, "__WORKLETS_VERSION_JS");
  if (jsVersionValue.isUndefined()) {
    jsVersionValue = mainRuntime.global().getProperty(mainRuntime, "_WORKLETS_VERSION_JS");
  }
  worklets::checkJSVersion(
      mainRuntime,
      jsVersionValue,
      mainLogger,
      cppVersion,
      "Worklets",
      "https://docs.swmansion.com/react-native-worklets/docs");
}
#else
void checkJSVersion(jsi::Runtime &mainRuntime, const std::shared_ptr<worklets::MainLogger> &mainLogger) {
  // In release builds we don't check the version, hence
  // this function is a NOOP.
}
#endif // NDEBUG

}; // namespace worklets
