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
    jsi::Runtime *rnRuntime,
    const std::shared_ptr<facebook::react::CallInvoker> &jsCallInvoker,
    const std::shared_ptr<UIScheduler> &uiScheduler,
    jni::global_ref<JNetworking::javaobject> networking)
    : javaPart_(jni::make_global(jThis)),
      rnRuntime_(rnRuntime),
      rnRuntimeStatus_(std::make_shared<RNRuntimeStatus>()),
      initializer_(std::make_shared<WorkletsModuleProxyInitializer>(
          std::make_shared<JSScheduler>(*rnRuntime, jsCallInvoker, getIsOnJSQueueThread()),
          uiScheduler,
          getRuntimeBindings(javaPart_, std::move(networking)),
          rnRuntimeStatus_)) {}

jni::local_ref<WorkletsModule::jhybriddata> WorkletsModule::initHybrid(
    jni::alias_ref<jhybridobject> jThis, // NOLINT //(performance-unnecessary-value-param)
    jlong jsContext,
    jni::alias_ref<facebook::react::CallInvokerHolder::javaobject> jsCallInvokerHolder,
    jni::alias_ref<worklets::AndroidUIScheduler::javaobject> androidUIScheduler,
    jni::alias_ref<JNetworking::javaobject> networking // NOLINT //(performance-unnecessary-value-param)
) {
  auto jsCallInvoker = jsCallInvokerHolder->cthis()->getCallInvoker();
  auto rnRuntime = reinterpret_cast<jsi::Runtime *>(jsContext); // NOLINT //(performance-no-int-to-ptr)
  auto uiScheduler = androidUIScheduler->cthis()->getUIScheduler();
  return makeCxxInstance(jThis, rnRuntime, jsCallInvoker, uiScheduler, jni::make_global(networking));
}

void WorkletsModule::prepareProxyCpp() {
  std::shared_ptr<WorkletsModuleProxyInitializer> initializer;
  {
    std::lock_guard lock(stateMutex_);
    initializer = initializer_;
  }
  if (initializer) {
    initializer->prepareProxy();
  }
}

void WorkletsModule::beginBundleModeAOTCpp() {
  std::shared_ptr<WorkletsModuleProxyInitializer> initializer;
  {
    std::lock_guard lock(stateMutex_);
    initializer = initializer_;
  }
  if (initializer) {
    initializer->beginBundleModeAOT();
  }
}

void WorkletsModule::prepareBundleModeAOTCpp() {
  std::shared_ptr<WorkletsModuleProxyInitializer> initializer;
  jni::global_ref<WorkletsModule::javaobject> javaPart;
  {
    std::lock_guard lock(stateMutex_);
    initializer = initializer_;
    javaPart = javaPart_;
  }
  if (!initializer || !javaPart) {
    return;
  }
  initializer->prepareBundleModeAOT(
      [javaPart = std::move(javaPart)] { return loadBundleModeConfig(javaPart); });
}

void WorkletsModule::installTurboModuleCpp(jboolean bundleModeEnabled) {
  std::shared_ptr<WorkletsModuleProxyInitializer> initializer;
  jni::global_ref<WorkletsModule::javaobject> javaPart;
  {
    std::lock_guard lock(stateMutex_);
    initializer = initializer_;
    javaPart = javaPart_;
  }
  if (!initializer || !javaPart) {
    return;
  }
  auto proxy = initializer->finalize(
      *rnRuntime_,
      static_cast<bool>(bundleModeEnabled),
      [javaPart = std::move(javaPart)] { return loadBundleModeConfig(javaPart); });
  {
    std::lock_guard lock(stateMutex_);
    if (initializer_) {
      workletsModuleProxy_ = std::move(proxy);
    }
  }
}

std::shared_ptr<RuntimeBindings> WorkletsModule::getRuntimeBindings(
    const jni::global_ref<jhybridobject> &javaPart,
    jni::global_ref<JNetworking::javaobject> networking) {
  return std::make_shared<RuntimeBindings>(RuntimeBindings{
      .requestAnimationFrame = getRequestAnimationFrame(javaPart),
      .nativeLoggingHook = makeNativeLoggingHook(),
      .networkingBackend = std::make_shared<AndroidNetworkingBackend>(std::move(networking))});
}

BundleModeConfig WorkletsModule::loadBundleModeConfig(const jni::global_ref<jhybridobject> &javaPart) {
  static const auto jCreateScriptBufferWrapper =
      javaPart->getClass()->getMethod<JScriptBufferWrapper::javaobject()>("createScriptBufferWrapper");
  const auto jScriptBufferWrapper = jCreateScriptBufferWrapper(javaPart.get());
  const auto scriptBufferWrapper = jScriptBufferWrapper->cthis();
  return BundleModeConfig{
      .enabled = true, .script = scriptBufferWrapper->getScript(), .sourceURL = scriptBufferWrapper->getSourceUrl()};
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
  rnRuntimeStatus_->setDead();
  std::shared_ptr<WorkletsModuleProxyInitializer> initializer;
  {
    std::lock_guard lock(stateMutex_);
    initializer = initializer_;
  }
  if (initializer) {
    initializer->invalidate();
  }
  std::shared_ptr<WorkletsModuleProxy> proxy;
  {
    std::lock_guard lock(stateMutex_);
    initializer_.reset();
    javaPart_.reset();
    proxy = std::move(workletsModuleProxy_);
  }
}

void WorkletsModule::startCpp() {
  std::shared_ptr<WorkletsModuleProxy> proxy;
  {
    std::lock_guard lock(stateMutex_);
    proxy = workletsModuleProxy_;
  }
  if (proxy) {
    proxy->start();
  }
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
