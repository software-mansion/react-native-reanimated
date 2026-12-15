#pragma once

#include <jsi/jsi.h>
#include <worklets/NativeModules/WorkletsModuleProxy.h>
#include <worklets/Tools/MainLogger.h>
#include <worklets/Tools/MainRuntimeStatus.h>
#include <memory>

using namespace facebook;

namespace worklets {

class MainRuntimeDecorator {
 public:
  static void decorate(
      jsi::Runtime &mainRuntime,
      jsi::Object &&jsiWorkletsModuleProxy,
      const std::shared_ptr<MainLogger> &mainLogger,
      const std::shared_ptr<MainRuntimeStatus> &mainRuntimeStatus);

 private:
  static void installReloadTestBindings(jsi::Runtime &mainRuntime);

#ifdef IS_REANIMATED_EXAMPLE_APP
  static void installDebugBindings(jsi::Runtime &mainRuntime);
#endif // IS_REANIMATED_EXAMPLE_APP
};

} // namespace worklets
