#pragma once

#include <reanimated/NativeModules/ReanimatedModuleProxy.h>

#include <jsi/jsi.h>

#include <memory>

using namespace facebook;

namespace reanimated {

class MainRuntimeDecorator {
 public:
  static void decorate(
      jsi::Runtime &mainRuntime,
      jsi::Runtime &uiRuntime,
      const std::shared_ptr<ReanimatedModuleProxy> &reanimatedModuleProxy);

#ifdef IS_REANIMATED_EXAMPLE_APP
 private:
  static void installDebugBindings(
      jsi::Runtime &mainRuntime,
      const std::shared_ptr<ReanimatedModuleProxy> &reanimatedModuleProxy);
#endif // IS_REANIMATED_EXAMPLE_APP
};

} // namespace reanimated
