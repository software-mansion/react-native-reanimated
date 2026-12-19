#pragma once

#include <jsi/jsi.h>
#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/Tools/PlatformDepMethodsHolder.h>

#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <utility>

using namespace facebook;

namespace reanimated {

class UIEventHandler;

class UIEventHandlerRegistry {
  std::map<std::pair<int, std::string>, std::unordered_map<uint64_t, std::shared_ptr<UIEventHandler>>>
      eventMappingsWithTag;
  std::map<std::string, std::unordered_map<uint64_t, std::shared_ptr<UIEventHandler>>> eventMappingsWithoutTag;
  std::map<uint64_t, std::shared_ptr<UIEventHandler>> eventHandlers;
  std::mutex instanceMutex;
  // Called under instanceMutex, so its calls come in the order of the changes they report.
  const SetEventWaitedForFunction setEventWaitedFor;

  void reportEventWaitedFor(const UIEventHandler &eventHandler, const bool isWaitedFor) const;

 public:
  explicit UIEventHandlerRegistry(SetEventWaitedForFunction setEventWaitedFor = nullptr);

  void registerEventHandler(const std::shared_ptr<UIEventHandler> &eventHandler);
  void unregisterEventHandler(const uint64_t id);

  void processEvent(
      const std::shared_ptr<worklets::WorkletRuntime> &uiRuntime,
      const double eventTimestamp,
      const std::string &eventName,
      const int emitterReactTag,
      const jsi::Value &eventPayload);

  bool isAnyHandlerWaitingForEvent(const std::string &eventName, const int emitterReactTag);
};

} // namespace reanimated
