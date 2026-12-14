#include <worklets/NativeModules/JSIWorkletsModuleProxy.h>
#include <worklets/NativeModules/WorkletsModuleProxy.h>
#include <worklets/RunLoop/AsyncQueueImpl.h>
#include <worklets/WorkletRuntime/MainRuntimeWorkletDecorator.h>
#include <worklets/WorkletRuntime/RuntimeBindings.h>
#include <worklets/WorkletRuntime/RuntimeData.h>
#include <worklets/WorkletRuntime/UIRuntimeDecorator.h>

#include <worklets/Compat/ReactNativeDebug.h>

#include <memory>
#include <stdexcept>

using namespace facebook;

namespace worklets {

void WorkletsModuleProxy::start() {
  react_native_assert(jsScheduler_->canInvokeSyncOnJS() && "start must be called on the JS thread");
  if (!mainRuntimeProxy_) [[unlikely]] {
    throw std::runtime_error("[Worklets] WorkletsModuleProxy must be attached to the Main Runtime before start.");
  }
  if (uiRuntimeStarted_) {
    return;
  }

  startUIRuntime(JSIWorkletsModuleProxy::createForNewRuntime(mainRuntimeProxy_, RuntimeData::uiRuntimeId));
}

WorkletsModuleProxy::WorkletsModuleProxy(
    const std::shared_ptr<JSScheduler> &jsScheduler,
    const std::shared_ptr<UIScheduler> &uiScheduler,
    const std::shared_ptr<RuntimeBindings> &runtimeBindings,
    const std::shared_ptr<MainRuntimeStatus> &mainRuntimeStatus)
    : jsScheduler_(jsScheduler),
      uiScheduler_(uiScheduler),
      jsLogger_(std::make_shared<JSLogger>(jsScheduler_)),
      runtimeBindings_(runtimeBindings),
      bundleModeConfig_{},
      memoryManager_(std::make_shared<MemoryManager>()),
      runtimeManager_(std::make_shared<RuntimeManager>()),
      mainRuntimeStatus_(mainRuntimeStatus),
      networking_(
          runtimeBindings->networkingBackend ? std::make_shared<Networking>(runtimeBindings->networkingBackend)
                                             : nullptr),
      uiWorkletRuntime_(runtimeManager_->createUninitializedUIRuntime(std::make_shared<AsyncQueueUI>(uiScheduler_))),
      uiRuntimeStarted_(false) {}

void WorkletsModuleProxy::startUIRuntimeInBundleModeAOT(const BundleModeConfig &bundleModeConfig) {
  if (mainRuntimeProxy_) [[unlikely]] {
    throw std::runtime_error("[Worklets] startUIRuntimeInBundleModeAOT must be called before attachToMainRuntime.");
  }
  if (uiRuntimeStarted_) [[unlikely]] {
    throw std::runtime_error("[Worklets] The UI Worklet Runtime was already started.");
  }

  bundleModeConfig_ = bundleModeConfig;
  startUIRuntime(std::make_shared<JSIWorkletsModuleProxy>(
      jsScheduler_,
      uiScheduler_,
      memoryManager_,
      runtimeManager_,
      uiWorkletRuntime_,
      runtimeBindings_,
      networking_,
      bundleModeConfig_,
      mainRuntimeStatus_,
      RuntimeData::uiRuntimeId));
}

void WorkletsModuleProxy::attachToMainRuntime(
    jsi::Runtime &mainRuntime,
    const std::optional<BundleModeConfig> &bundleModeConfig) {
  react_native_assert(jsScheduler_->canInvokeSyncOnJS() && "attachToMainRuntime must be called on the JS thread");
  if (mainRuntimeProxy_) [[unlikely]] {
    throw std::runtime_error("[Worklets] WorkletsModuleProxy is already attached to the Main Runtime.");
  }
  if (uiRuntimeStarted_ && bundleModeConfig.has_value()) [[unlikely]] {
    throw std::runtime_error("[Worklets] The Bundle Mode config was already set by startUIRuntimeInBundleModeAOT.");
  }
  if (!uiRuntimeStarted_ && !bundleModeConfig.has_value()) [[unlikely]] {
    throw std::runtime_error(
        "[Worklets] attachToMainRuntime requires a Bundle Mode config unless startUIRuntimeInBundleModeAOT was called.");
  }

  if (bundleModeConfig.has_value()) {
    bundleModeConfig_ = *bundleModeConfig;
  }
  mainRuntimeProxy_ = std::make_shared<JSIWorkletsModuleProxy>(
      jsScheduler_,
      uiScheduler_,
      memoryManager_,
      runtimeManager_,
      uiWorkletRuntime_,
      runtimeBindings_,
      networking_,
      bundleModeConfig_,
      mainRuntimeStatus_,
      RuntimeData::mainRuntimeId);

  MainRuntimeWorkletDecorator::decorate(
      mainRuntime, mainRuntimeProxy_->toOptimizedObject(mainRuntime), jsLogger_, mainRuntimeStatus_);
}

WorkletsModuleProxy::~WorkletsModuleProxy() {
  if (networking_) {
    networking_->abortAll();
  }
  animationFrameBatchinator_.reset();
  uiWorkletRuntime_.reset();
}

void WorkletsModuleProxy::startUIRuntime(const std::shared_ptr<JSIWorkletsModuleProxy> &uiRuntimeProxy) {
  uiWorkletRuntime_->init(uiRuntimeProxy);

  animationFrameBatchinator_ =
      std::make_shared<AnimationFrameBatchinator>(uiWorkletRuntime_, runtimeBindings_->requestAnimationFrame);

  UIRuntimeDecorator::decorate(
      uiWorkletRuntime_->getJSIRuntime(), animationFrameBatchinator_->getJsiRequestAnimationFrame());

  uiRuntimeStarted_ = true;
}

} // namespace worklets
