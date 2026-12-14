#include <reanimated/RuntimeDecorators/MainRuntimeDecorator.h>
#include <reanimated/Tools/ReaJSIUtils.h>
#include <reanimated/Tools/ReanimatedVersion.h>

#include <memory>

namespace reanimated {

void MainRuntimeDecorator::decorate(
    jsi::Runtime &mainRuntime,
    jsi::Runtime &uiRuntime,
    const std::shared_ptr<ReanimatedModuleProxy> &reanimatedModuleProxy) {
  auto workletRuntimeValue = mainRuntime.global()
                                 .getPropertyAsObject(mainRuntime, "ArrayBuffer")
                                 .asFunction(mainRuntime)
                                 .callAsConstructor(mainRuntime, {static_cast<double>(sizeof(void *))});
  uintptr_t *workletRuntimeData = reinterpret_cast<uintptr_t *>(
      workletRuntimeValue.getObject(mainRuntime).getArrayBuffer(mainRuntime).data(mainRuntime));
  workletRuntimeData[0] = reinterpret_cast<uintptr_t>(&uiRuntime);
  mainRuntime.global().setProperty(mainRuntime, "__WORKLET_RUNTIME", workletRuntimeValue);

#ifndef NDEBUG
  checkJSVersion(mainRuntime);
#endif // NDEBUG

#ifdef IS_REANIMATED_EXAMPLE_APP
  installDebugBindings(mainRuntime, reanimatedModuleProxy);
#endif // IS_REANIMATED_EXAMPLE_APP

  injectReanimatedCppVersion(mainRuntime);

  mainRuntime.global().setProperty(
      mainRuntime, "_REANIMATED_IS_REDUCED_MOTION", reanimatedModuleProxy->isReducedMotion());

  mainRuntime.global().setProperty(
      mainRuntime, "__reanimatedModuleProxy", reanimatedModuleProxy->toOptimizedObject(mainRuntime));
}

#ifdef IS_REANIMATED_EXAMPLE_APP
void MainRuntimeDecorator::installDebugBindings(
    jsi::Runtime &mainRuntime,
    const std::shared_ptr<ReanimatedModuleProxy> &reanimatedModuleProxy) {
#if defined(TARGET_OS_X) && TARGET_OS_X
  jsi_utils::installJsiFunction(
      mainRuntime, "__getTagFromShadowNodeWrapper", [](jsi::Runtime &rt, const jsi::Value &shadowNodeWrapper) {
        auto node = Bridging<std::shared_ptr<const ShadowNode>>::fromJs(rt, shadowNodeWrapper);
        return jsi::Value(rt, static_cast<double>(node->getTag()));
      });
#endif // TARGET_OS_X

  jsi_utils::installJsiFunction(
      mainRuntime, "_registriesLeakCheck", reanimatedModuleProxy->createRegistriesLeakCheck());
}
#endif // IS_REANIMATED_EXAMPLE_APP

} // namespace reanimated
