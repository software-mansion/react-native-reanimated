#include <worklets/Tools/JSScheduler.h>
#include <worklets/Tools/ScriptBuffer.h>
#include <worklets/WorkletRuntime/BundleModeConfig.h>
#include <worklets/WorkletRuntime/RuntimeBindings.h>
#include <worklets/android/AnimationFrameCallback.h>
#include <worklets/android/WorkletsModule.h>

#include <memory>
#include <string>
#include <utility>

namespace worklets {

using namespace facebook;
using namespace react;

WorkletsModule::WorkletsModule(
    jni::alias_ref<jhybridobject> jThis, // NOLINT //(performance-unnecessary-value-param)
    jsi::Runtime *mainRuntime,
    const std::shared_ptr<facebook::react::CallInvoker> &jsCallInvoker,
    const std::shared_ptr<UIScheduler> &uiScheduler,
    jni::global_ref<JNetworking::javaobject> networking)
    : javaPart_(jni::make_global(jThis)),
      mainRuntime_(mainRuntime),
      mainRuntimeStatus_(std::make_shared<MainRuntimeStatus>()),
      initializer_(std::make_shared<WorkletsModuleProxyInitializer>(
          std::make_shared<JSScheduler>(*mainRuntime, jsCallInvoker, getIsOnJSQueueThread()),
          uiScheduler,
          getRuntimeBindings(javaPart_, std::move(networking)),
          mainRuntimeStatus_)) {}

jni::local_ref<WorkletsModule::jhybriddata> WorkletsModule::initHybrid(
    jni::alias_ref<jhybridobject> jThis, // NOLINT //(performance-unnecessary-value-param)
    jlong jsContext,
    jni::alias_ref<facebook::react::CallInvokerHolder::javaobject> jsCallInvokerHolder,
    jni::alias_ref<worklets::AndroidUIScheduler::javaobject> androidUIScheduler,
    jni::alias_ref<JNetworking::javaobject> networking // NOLINT //(performance-unnecessary-value-param)
) {
  auto jsCallInvoker = jsCallInvokerHolder->cthis()->getCallInvoker();
  auto mainRuntime = reinterpret_cast<jsi::Runtime *>(jsContext); // NOLINT //(performance-no-int-to-ptr)
  auto uiScheduler = androidUIScheduler->cthis()->getUIScheduler();
  return makeCxxInstance(jThis, mainRuntime, jsCallInvoker, uiScheduler, jni::make_global(networking));
}

void WorkletsModule::prepareProxyCpp() {
  initializer_->prepareProxy();
}

void WorkletsModule::beginBundleModeAOTCpp() {
  initializer_->beginBundleModeAOT();
}

void WorkletsModule::prepareBundleModeAOTCpp() {
  initializer_->prepareBundleModeAOT([this] { return loadBundleModeConfig(); });
}

void WorkletsModule::installTurboModuleCpp() {
  workletsModuleProxy_ = initializer_->finalize(*mainRuntime_, [this] { return loadBundleModeConfig(); });
}

std::shared_ptr<RuntimeBindings> WorkletsModule::getRuntimeBindings(
    const jni::global_ref<jhybridobject> &javaPart,
    jni::global_ref<JNetworking::javaobject> networking) {
  return std::make_shared<RuntimeBindings>(RuntimeBindings{
      .requestAnimationFrame = getRequestAnimationFrame(javaPart),
      .nativeLoggingHook = makeNativeLoggingHook(),
      .networkingBackend = std::make_shared<AndroidNetworkingBackend>(std::move(networking))});
}

BundleModeConfig WorkletsModule::loadBundleModeConfig() {
  static const auto jCreateScriptBufferWrapper =
      getJniMethod<JScriptBufferWrapper::javaobject()>("createScriptBufferWrapper");
  const auto jScriptBufferWrapper = jCreateScriptBufferWrapper(javaPart_.get());
  const auto scriptBufferWrapper = jScriptBufferWrapper->cthis();
  return BundleModeConfig{.script = scriptBufferWrapper->getScript(), .sourceURL = scriptBufferWrapper->getSourceUrl()};
}

RuntimeBindings::RequestAnimationFrame WorkletsModule::getRequestAnimationFrame(
    const jni::global_ref<jhybridobject> &javaPart) {
  return [javaPart](std::function<void(const double)> &&callback) -> void {
    static const auto jRequestAnimationFrame =
        javaPart->getClass()->getMethod<void(AnimationFrameCallback::javaobject)>("requestAnimationFrame");
    jRequestAnimationFrame(javaPart.get(), AnimationFrameCallback::newObjectCxxArgs(std::move(callback)).get());
  };
}

std::function<bool()> WorkletsModule::getIsOnJSQueueThread() {
  return [javaPart = javaPart_]() -> bool {
    static const auto jIsOnJSQueueThread = javaPart->getClass()->getMethod<jboolean()>("isOnJSQueueThread");
    return jIsOnJSQueueThread(javaPart);
  };
}

void WorkletsModule::invalidateCpp() {
  mainRuntimeStatus_->setDead();
  initializer_->invalidate();
  initializer_.reset();
  javaPart_.reset();
  workletsModuleProxy_.reset();
}

void WorkletsModule::startCpp() {
  workletsModuleProxy_->start();
}

void WorkletsModule::registerNatives() {
  registerHybrid({
      makeNativeMethod("initHybrid", WorkletsModule::initHybrid),
      makeNativeMethod("prepareProxyCpp", WorkletsModule::prepareProxyCpp),
      makeNativeMethod("beginBundleModeAOTCpp", WorkletsModule::beginBundleModeAOTCpp),
      makeNativeMethod("prepareBundleModeAOTCpp", WorkletsModule::prepareBundleModeAOTCpp),
      makeNativeMethod("installTurboModuleCpp", WorkletsModule::installTurboModuleCpp),
      makeNativeMethod("invalidateCpp", WorkletsModule::invalidateCpp),
      makeNativeMethod("startCpp", WorkletsModule::startCpp),
  });
}

} // namespace worklets
