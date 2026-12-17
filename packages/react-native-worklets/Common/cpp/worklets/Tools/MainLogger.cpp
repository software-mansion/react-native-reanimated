#include <worklets/Tools/MainLogger.h>

#include <memory>
#include <string>
#include <utility>

namespace worklets {

void MainLogger::warnOnJS(const std::string &warning) const {
#ifndef NDEBUG
  jsScheduler_->scheduleOnJS([warning](jsi::Runtime &mainRuntime) {
    auto console = mainRuntime.global().getPropertyAsObject(mainRuntime, "console");
    auto warn = console.getPropertyAsFunction(mainRuntime, "warn");
    warn.call(mainRuntime, jsi::String::createFromUtf8(mainRuntime, warning));
  });
#endif // NDEBUG
}

void MainLogger::reportFatalErrorOnJS(
    const std::shared_ptr<JSScheduler> &jsScheduler,
    JSErrorData &&jsErrorData,
    bool force) {
  auto job = [jsErrorData = std::move(jsErrorData), force](jsi::Runtime &mainRuntime) {
    reportFatalErrorOnJS(mainRuntime, jsErrorData, force);
  };
  if (jsScheduler->canInvokeSyncOnJS()) {
    jsScheduler->invokeSyncOnJS(job);
  } else {
    jsScheduler->scheduleOnJS(job);
  }
}

void MainLogger::reportFatalErrorOnJS(jsi::Runtime &mainRuntime, const JSErrorData &jsErrorData, bool force) {
  const auto &global = mainRuntime.global();
  const auto errorInstance = mainRuntime.global()
                                 .getPropertyAsFunction(mainRuntime, "Error")
                                 .callAsConstructor(mainRuntime)
                                 .asObject(mainRuntime);

  errorInstance.setProperty(mainRuntime, "message", jsi::String::createFromUtf8(mainRuntime, jsErrorData.message));

  errorInstance.setProperty(mainRuntime, "stack", jsi::String::createFromUtf8(mainRuntime, jsErrorData.stack));

  errorInstance.setProperty(mainRuntime, "name", jsi::String::createFromUtf8(mainRuntime, jsErrorData.name));

  const auto &reportFatalErrorFunction = global.getPropertyAsFunction(mainRuntime, "__reportFatalRemoteError");
  reportFatalErrorFunction.call(mainRuntime, errorInstance, force);
}

#ifndef NDEBUG
static std::string labelStackFrames(const std::string &rawStack, const std::string &label) {
  static const std::string sep = "\n    at";
  std::string result;
  size_t pos = rawStack.find(sep);
  while (pos != std::string::npos) {
    size_t next = rawStack.find(sep, pos + sep.size());
    size_t end = (next == std::string::npos) ? rawStack.size() : next;
    const auto frame = rawStack.substr(pos + sep.size(), end - (pos + sep.size()));
    if (frame.starts_with(" [")) {
      result += sep;
    } else {
      result += "\n    at [";
      result += label;
      result += "]:";
    }
    result += frame;
    pos = next;
  }
  return result;
}

void MainLogger::handleJSError(
    const std::shared_ptr<JSScheduler> &jsScheduler,
    jsi::Runtime &workletRuntime,
    const std::string &runtimeName,
    jsi::JSError &error,
    const std::optional<std::string> &scheduleStack) {
  std::string name = "WorkletsError";
  const auto &errVal = error.value();
  if (errVal.isObject()) {
    auto errObj = errVal.asObject(workletRuntime);
    try {
      if (errObj.hasProperty(workletRuntime, "name")) {
        auto nameVal = errObj.getProperty(workletRuntime, "name");
        if (nameVal.isString()) {
          name = nameVal.asString(workletRuntime).utf8(workletRuntime);
        }
      }
    } catch (const jsi::JSError &) {}
  }

  const auto &message = error.getMessage();
  const auto combined = joinStacks(message, error.getStack(), runtimeName, scheduleStack);
  reportFatalErrorOnJS(jsScheduler, JSErrorData{.message = message, .stack = combined, .name = name});
}

std::string MainLogger::joinStacks(
    const std::string &message,
    const std::string &rawStack,
    const std::string &runtimeName,
    const std::optional<std::string> &scheduleStack) {
  std::string combined = message + labelStackFrames(rawStack, runtimeName);
  if (scheduleStack.has_value()) {
    auto pos = scheduleStack->find("\n    at");
    if (pos != std::string::npos) {
      combined += scheduleStack->substr(pos);
    }
  }
  return combined;
}
#endif // NDEBUG

} // namespace worklets
