#include <react/fabric/Binding.h>
#include <reanimated/Compat/ReactNativeFeatureFlagsCompat.h>
#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/RuntimeDecorators/RNRuntimeDecorator.h>
#include <reanimated/Tools/FeatureFlags.h>
#include <reanimated/Tools/PlatformDepMethodsHolder.h>
#include <reanimated/Tools/ReanimatedVersion.h>
#include <reanimated/android/AnimationFrameCallback.h>
#include <reanimated/android/EventHandler.h>
#include <reanimated/android/KeyboardWorkletWrapper.h>
#include <reanimated/android/NativeProxy.h>
#include <reanimated/android/PseudoSelectorCallback.h>
#include <reanimated/android/SensorSetter.h>

#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace reanimated {

using namespace worklets;
using namespace facebook;
using namespace react;

NativeProxy::NativeProxy(
    jni::alias_ref<NativeProxy::javaobject> jThis, // NOLINT //(performance-unnecessary-value-param)
    jsi::Runtime *rnRuntime,
    const std::shared_ptr<facebook::react::CallInvoker> &jsCallInvoker,
    jni::alias_ref<facebook::react::JFabricUIManager::javaobject> fabricUIManager,
    const std::shared_ptr<WorkletRuntime> &uiRuntime,
    const std::shared_ptr<UIScheduler> &uiScheduler)
    : javaPart_(jni::make_global(jThis)),
      strongThis_(
          this,
          [](NativeProxy *self) {
            // The Java part can destroy `self` as soon as it is released, so move it out first.
            const auto javaPart = std::move(self->javaPart_);
          }),
      rnRuntime_(rnRuntime),
      uiRuntime_(uiRuntime),
      reanimatedModuleProxy_(std::make_shared<ReanimatedModuleProxy>(
          uiRuntime,
          uiScheduler,
          *rnRuntime,
          jsCallInvoker,
          getPlatformDependentMethods(),
          getIsReducedMotion())) {
#ifndef NDEBUG
  checkJavaVersion();
  injectCppVersion();
#endif // NDEBUG
  reanimatedModuleProxy_->init(getPlatformDependentMethods());
  const auto &uiManager = fabricUIManager->getBinding()->getScheduler()->getUIManager();
  reanimatedModuleProxy_->initializeFabric(uiManager);
  registerEventHandler();
  // removed temporarily, event listener mechanism needs to be fixed on RN side
  // eventListener_ = std::make_shared<EventListener>(
  //     [reanimatedModuleProxy,
  //      getAnimationTimestamp](const RawEvent &rawEvent) {
  //       return reanimatedModuleProxy->handleRawEvent(
  //           rawEvent, getAnimationTimestamp());
  //     });
  // reactScheduler_ = binding->getScheduler();
  // reactScheduler_->addEventListener(eventListener_);
}

NativeProxy::~NativeProxy() {
  // removed temporary, new event listener mechanism need fix on the RN side
  // reactScheduler_->removeEventListener(eventListener_);
}

jni::local_ref<NativeProxy::jhybriddata> NativeProxy::initHybrid(
    jni::alias_ref<jhybridobject> jThis, // NOLINT //(performance-unnecessary-value-param)
    jlong jsContext,
    jni::alias_ref<facebook::react::CallInvokerHolder::javaobject> jsCallInvokerHolder,
    jni::alias_ref<facebook::react::JFabricUIManager::javaobject>
        fabricUIManager) // NOLINT //(performance-unnecessary-value-param)
{
  auto jsCallInvoker = jsCallInvokerHolder->cthis()->getCallInvoker();
  auto &rnRuntime = *reinterpret_cast<jsi::Runtime *>(jsContext); // NOLINT //(performance-no-int-to-ptr)
  const auto global = rnRuntime.global();
  const auto uiRuntime =
      getWorkletRuntimeFromHolder(rnRuntime, global.getPropertyAsObject(rnRuntime, "__UI_WORKLET_RUNTIME_HOLDER"));

  const auto uiScheduler =
      getUISchedulerFromHolder(rnRuntime, global.getPropertyAsObject(rnRuntime, "__UI_SCHEDULER_HOLDER"));

  return makeCxxInstance(jThis, &rnRuntime, jsCallInvoker, fabricUIManager, uiRuntime, uiScheduler);
}

#ifndef NDEBUG
void NativeProxy::checkJavaVersion() {
  std::string javaVersion;
  try {
    javaVersion = getJniMethod<jstring()>("getReanimatedJavaVersion")(javaPart_.get())->toStdString();
  } catch (std::exception &) {
    throw std::runtime_error(
        std::string("[Reanimated] C++ side failed to resolve Java code version.\n") +
        "See `https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#c-side-failed-to-resolve-java-code-version` for more details.");
  }

  auto cppVersion = getReanimatedCppVersion();
  if (cppVersion != javaVersion) {
    throw std::runtime_error(
        std::string("[Reanimated] Mismatch between C++ code version and Java code version (") + cppVersion + " vs. " +
        javaVersion + " respectively).\n" +
        "See `https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#mismatch-between-c-code-version-and-java-code-version` for more details.");
  }
}

void NativeProxy::injectCppVersion() {
  auto cppVersion = getReanimatedCppVersion();
  try {
    static const auto method = getJniMethod<void(jni::local_ref<JString>)>("setCppVersion");
    method(javaPart_.get(), make_jstring(cppVersion));
  } catch (std::exception &) {
    throw std::runtime_error(
        std::string("[Reanimated] C++ side failed to resolve Java code version (injection).\n") +
        "See `https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#c-side-failed-to-resolve-java-code-version` for more details.");
  }
}
#endif // NDEBUG

void NativeProxy::installJSIBindings() {
  jsi::Runtime &rnRuntime = *rnRuntime_;
  auto &uiRuntime = getJSIRuntimeFromWorkletRuntime(uiRuntime_);
  RNRuntimeDecorator::decorate(rnRuntime, uiRuntime, reanimatedModuleProxy_);
}

bool NativeProxy::isAnyHandlerWaitingForEvent(const std::string &eventName, const int emitterReactTag) {
  return reanimatedModuleProxy_->isAnyHandlerWaitingForEvent(eventName, emitterReactTag);
}

void NativeProxy::performOperations() {
  if constexpr (!StaticFeatureFlags::getFlag("USE_ANIMATION_BACKEND")) {
    reanimatedModuleProxy_->performOperations();
  }
}

bool NativeProxy::performNonLayoutOperations() {
  return reanimatedModuleProxy_->performNonLayoutOperations();
}

void NativeProxy::flushDeferredOperations() {
  if constexpr (StaticFeatureFlags::getFlag("USE_ANIMATION_BACKEND")) {
    reanimatedModuleProxy_->flushDeferredEventUpdates();
  } else {
    reanimatedModuleProxy_->performOperations();
  }
}

bool NativeProxy::isAnimationBackendEnabled() {
  return StaticFeatureFlags::getFlag("USE_ANIMATION_BACKEND");
}

bool NativeProxy::hasSynchronousWritesTracker() {
  return reanimatedModuleProxy_->hasSynchronousWritesTracker();
}

bool NativeProxy::hasSharedElementTransitions() {
  return StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS");
}

bool NativeProxy::isMountingCoordinatorPullModelEnabled() {
  return reanimated::isMountingCoordinatorPullModelEnabled();
}

void NativeProxy::rewriteSynchronousProps() {
  reanimatedModuleProxy_->rewriteSynchronousProps();
}

bool NativeProxy::getIsReducedMotion() {
  static const auto method = getJniMethod<jboolean()>("getIsReducedMotion");
  return method(javaPart_.get());
}

void NativeProxy::toggleSlowAnimationsOnUIRuntime() {
  reanimatedModuleProxy_->toggleSlowAnimationsOnUIRuntime();
}

void NativeProxy::registerNatives() {
  registerHybrid(
      {makeNativeMethod("initHybrid", NativeProxy::initHybrid),
       makeNativeMethod("installJSIBindings", NativeProxy::installJSIBindings),
       makeNativeMethod("isAnyHandlerWaitingForEventCpp", NativeProxy::isAnyHandlerWaitingForEvent),
       makeNativeMethod("performOperationsCpp", NativeProxy::performOperations),
       makeNativeMethod("performNonLayoutOperationsCpp", NativeProxy::performNonLayoutOperations),
       makeNativeMethod("flushDeferredOperationsCpp", NativeProxy::flushDeferredOperations),
       makeNativeMethod("isAnimationBackendEnabled", NativeProxy::isAnimationBackendEnabled),
       makeNativeMethod("hasSynchronousWritesTracker", NativeProxy::hasSynchronousWritesTracker),
       makeNativeMethod("hasSharedElementTransitions", NativeProxy::hasSharedElementTransitions),
       makeNativeMethod("isMountingCoordinatorPullModelEnabled", NativeProxy::isMountingCoordinatorPullModelEnabled),
       makeNativeMethod("rewriteSynchronousProps", NativeProxy::rewriteSynchronousProps),
       makeNativeMethod("invalidateCpp", NativeProxy::invalidateCpp),
       makeNativeMethod("toggleSlowAnimationsOnUIRuntime", NativeProxy::toggleSlowAnimationsOnUIRuntime)});
}

void NativeProxy::requestRender(std::function<void(double)> onRender) {
  static const auto method = getJniMethod<void(AnimationFrameCallback::javaobject)>("requestRender");
  method(javaPart_.get(), AnimationFrameCallback::newObjectCxxArgs(std::move(onRender)).get());
}

void NativeProxy::registerEventHandler() {
  auto eventHandler = bindThis(&NativeProxy::handleEvent);
  static const auto method = getJniMethod<void(EventHandler::javaobject)>("registerEventHandler");
  method(javaPart_.get(), EventHandler::newObjectCxxArgs(std::move(eventHandler)).get());
}

void NativeProxy::maybeFlushUIUpdatesQueue() {
  static const auto method = getJniMethod<void()>("maybeFlushUIUpdatesQueue");
  method(javaPart_.get());
}

std::optional<std::unique_ptr<int[]>> NativeProxy::preserveMountedTags(std::vector<int> &tags) {
  if (tags.empty()) {
    return {};
  }

  static const auto method = getJniMethod<jboolean(jni::alias_ref<jni::JArrayInt>)>("preserveMountedTags");
  auto jArrayInt = jni::JArrayInt::newArray(tags.size());
  jArrayInt->setRegion(0, tags.size(), tags.data());

  if (!method(javaPart_.get(), jArrayInt)) {
    return {};
  }

  auto region = jArrayInt->getRegion(0, tags.size());
  return region;
}

void NativeProxy::releaseViewTransitions(std::vector<int> &tags, bool isBatchQueued) {
  static const auto method = getJniMethod<void(jni::alias_ref<jni::JArrayInt>, jboolean)>("releaseViewTransitions");
  auto jArrayInt = jni::JArrayInt::newArray(tags.size());
  jArrayInt->setRegion(0, tags.size(), tags.data());
  method(javaPart_.get(), jArrayInt, isBatchQueued);
}

void NativeProxy::setSharedTransitionOverlay(const SurfaceId surfaceId, const std::optional<Tag> tag) {
  static const auto method = getJniMethod<void(int, int)>("setSharedTransitionOverlay");
  method(javaPart_.get(), surfaceId, tag.value_or(-1));
}

bool NativeProxy::canShowSharedTransitionOverlay() {
  static const auto method = getJniMethod<jboolean()>("canShowSharedTransitionOverlay");
  return method(javaPart_.get());
}

// Android animators write the view on every frame, so the view's props are the presented ones.
std::optional<MountedViewProps> NativeProxy::obtainMountedViewProps(Tag tag, bool /*presented*/) {
  static const auto method = getJniMethod<jni::local_ref<jni::JArrayDouble>(int)>("obtainMountedViewProps");
  auto values = method(javaPart_.get(), tag);
  if (!values) {
    return std::nullopt;
  }
  const auto region = values->getRegion(0, 6);
  return MountedViewProps{
      .x = region[0],
      .y = region[1],
      .width = region[2],
      .height = region[3],
      .opacity = region[4],
      .backgroundColor = static_cast<int>(region[5]),
  };
}

void NativeProxy::synchronouslyUpdateUIProps(
    const std::vector<int> &intBuffer,
    const std::vector<double> &doubleBuffer) {
  static const auto method = getJniMethod<void(jni::alias_ref<jni::JArrayInt>, jni::alias_ref<jni::JArrayDouble>)>(
      "synchronouslyUpdateUIProps");
  auto jArrayInt = jni::JArrayInt::newArray(intBuffer.size());
  auto jArrayDouble = jni::JArrayDouble::newArray(doubleBuffer.size());
  jArrayInt->setRegion(0, intBuffer.size(), intBuffer.data());
  jArrayDouble->setRegion(0, doubleBuffer.size(), doubleBuffer.data());
  method(javaPart_.get(), jArrayInt, jArrayDouble);
}

bool NativeProxy::isSensorAvailable(int sensorType) {
  static const auto method = getJniMethod<jboolean(int)>("isSensorAvailable");
  return method(javaPart_.get(), sensorType);
}

int NativeProxy::registerSensor(int sensorType, int interval, int, std::function<void(double[], int)> setter) {
  static const auto method = getJniMethod<int(int, int, SensorSetter::javaobject)>("registerSensor");
  return method(javaPart_.get(), sensorType, interval, SensorSetter::newObjectCxxArgs(std::move(setter)).get());
}
void NativeProxy::unregisterSensor(int sensorId) {
  static const auto method = getJniMethod<void(int)>("unregisterSensor");
  method(javaPart_.get(), sensorId);
}

void NativeProxy::setGestureState(int handlerTag, int newState) {
  static const auto method = getJniMethod<void(int, int)>("setGestureState");
  method(javaPart_.get(), handlerTag, newState);
}

int NativeProxy::subscribeForKeyboardEvents(
    std::function<void(int, int)> callback,
    bool isStatusBarTranslucent,
    bool isNavigationBarTranslucent) {
  static const auto method =
      getJniMethod<int(KeyboardWorkletWrapper::javaobject, bool, bool)>("subscribeForKeyboardEvents");
  return method(
      javaPart_.get(),
      KeyboardWorkletWrapper::newObjectCxxArgs(std::move(callback)).get(),
      isStatusBarTranslucent,
      isNavigationBarTranslucent);
}

void NativeProxy::unsubscribeFromKeyboardEvents(int listenerId) {
  static const auto method = getJniMethod<void(int)>("unsubscribeFromKeyboardEvents");
  method(javaPart_.get(), listenerId);
}

void NativeProxy::attachPseudoSelector(Tag tag, PseudoSelector selector, std::function<void(bool)> callback) {
  static const auto method = getJniMethod<void(int, int, PseudoSelectorCallback::javaobject)>("attachPseudoSelector");
  method(
      javaPart_.get(),
      static_cast<int>(tag),
      static_cast<int>(selector),
      PseudoSelectorCallback::newObjectCxxArgs(std::move(callback)).get());
}

bool NativeProxy::cssAnimateTransition(
    const int viewTag,
    const int propertyId,
    const double fromValue,
    const double toValue,
    const double durationMs,
    const double startTimestampMs,
    const int easingId,
    const bool persistent) {
  static const auto method =
      getJniMethod<jboolean(int, int, double, double, double, double, int, jboolean)>("cssAnimateTransition");
  return method(
             javaPart_.get(),
             viewTag,
             propertyId,
             fromValue,
             toValue,
             durationMs,
             startTimestampMs,
             easingId,
             static_cast<jboolean>(persistent)) != JNI_FALSE;
}

void NativeProxy::cssRemoveTransition(const int viewTag, const int propertyId) {
  static const auto method = getJniMethod<void(int, int)>("cssRemoveTransition");
  method(javaPart_.get(), viewTag, propertyId);
}

void NativeProxy::cssDefineEasing(
    const int easingId,
    const int type,
    const std::vector<float> &pointsX,
    const std::vector<float> &pointsY) {
  static const auto method =
      getJniMethod<void(int, int, jni::alias_ref<jni::JArrayFloat>, jni::alias_ref<jni::JArrayFloat>)>(
          "cssDefineEasing");
  auto jPointsX = jni::JArrayFloat::newArray(pointsX.size());
  jPointsX->setRegion(0, pointsX.size(), pointsX.data());
  auto jPointsY = jni::JArrayFloat::newArray(pointsY.size());
  jPointsY->setRegion(0, pointsY.size(), pointsY.data());
  method(javaPart_.get(), easingId, type, jPointsX, jPointsY);
}

void NativeProxy::cssUndefineEasing(const int easingId) {
  static const auto method = getJniMethod<void(int)>("cssUndefineEasing");
  method(javaPart_.get(), easingId);
}

void NativeProxy::detachPseudoSelector(Tag tag, PseudoSelector selector) {
  static const auto method = getJniMethod<void(int, int)>("detachPseudoSelector");
  method(javaPart_.get(), static_cast<int>(tag), static_cast<int>(selector));
}

double NativeProxy::getAnimationTimestamp() {
  static const auto method = getJniMethod<jlong()>("getAnimationTimestamp");
  jlong output = method(javaPart_.get());
  return static_cast<double>(output);
}

void NativeProxy::handleEvent(
    jni::alias_ref<JString> eventName,
    jint emitterReactTag,
    jni::alias_ref<react::WritableMap> event,
    jboolean isInsideEventDispatch) {
  // handles RCTEvents from RNGestureHandler
  if (event.get() == nullptr) {
    // Ignore events with null payload.
    return;
  }
  // TODO: convert event directly to jsi::Value without JSON serialization
  std::string eventAsString;
  try {
    eventAsString = event->toString();
  } catch (...) {
    // Events from other libraries may contain NaN or INF values which
    // cannot be represented in JSON. See
    // https://github.com/software-mansion/react-native-reanimated/issues/1776
    // for details.
    return;
  }
  std::string eventJSON = eventAsString;
  if (eventJSON == "null") {
    return;
  }

  auto &uiRuntime = getJSIRuntimeFromWorkletRuntime(uiRuntime_);
  jsi::Value payload;
  try {
    payload = jsi::Value::createFromJsonUtf8(uiRuntime, reinterpret_cast<uint8_t *>(&eventJSON[0]), eventJSON.size());
  } catch (...) {
    // Ignore events with malformed JSON payload.
    return;
  }

  if constexpr (StaticFeatureFlags::getFlag("USE_ANIMATION_BACKEND")) {
    reanimatedModuleProxy_->handleEventAndFlush(
        eventName->toString(),
        emitterReactTag,
        payload,
        isInsideEventDispatch ? GrandCallbackSource::EventInAndroidDispatch : GrandCallbackSource::Event);
    if (isInsideEventDispatch) {
      deferPendingEventUpdates();
    }
  } else {
    reanimatedModuleProxy_->handleEvent(eventName->toString(), emitterReactTag, payload, getAnimationTimestamp());
  }
}

void NativeProxy::deferPendingEventUpdates() {
  if (!reanimatedModuleProxy_->hasPendingEventUpdates()) {
    return;
  }
  reanimatedModuleProxy_->startBackendIfNeeded();
  static const auto method = getJniMethod<void()>("deferLayoutOperations");
  method(javaPart_.get());
}

PlatformDepMethodsHolder NativeProxy::getPlatformDependentMethods() {
  auto getAnimationTimestamp = bindThis(&NativeProxy::getAnimationTimestamp);

  auto requestRender = bindThis(&NativeProxy::requestRender);

  auto preserveMountedTags = bindThis(&NativeProxy::preserveMountedTags);

  auto releaseViewTransitionsFunction = bindThis(&NativeProxy::releaseViewTransitions);

  auto setSharedTransitionOverlayFunction = bindThis(&NativeProxy::setSharedTransitionOverlay);

  auto canShowSharedTransitionOverlayFunction = bindThis(&NativeProxy::canShowSharedTransitionOverlay);

  auto synchronouslyUpdateUIPropsFunction = bindThis(&NativeProxy::synchronouslyUpdateUIProps);

  auto isSensorAvailableFunction = bindThis(&NativeProxy::isSensorAvailable);

  auto registerSensorFunction = bindThis(&NativeProxy::registerSensor);

  auto unregisterSensorFunction = bindThis(&NativeProxy::unregisterSensor);

  auto setGestureStateFunction = bindThis(&NativeProxy::setGestureState);

  auto subscribeForKeyboardEventsFunction = bindThis(&NativeProxy::subscribeForKeyboardEvents);

  auto unsubscribeFromKeyboardEventsFunction = bindThis(&NativeProxy::unsubscribeFromKeyboardEvents);

  auto maybeFlushUiUpdatesQueueFunction = bindThis(&NativeProxy::maybeFlushUIUpdatesQueue);

  auto attachPseudoSelectorFunction = bindThis(&NativeProxy::attachPseudoSelector);

  auto detachPseudoSelectorFunction = bindThis(&NativeProxy::detachPseudoSelector);

  auto obtainMountedViewPropsFunction = bindThis(&NativeProxy::obtainMountedViewProps);

  auto platformTransitionBackend = makePlatformTransitionBackend();

  return {
      requestRender,
      preserveMountedTags,
      releaseViewTransitionsFunction,
      setSharedTransitionOverlayFunction,
      canShowSharedTransitionOverlayFunction,
      synchronouslyUpdateUIPropsFunction,
      getAnimationTimestamp,
      isSensorAvailableFunction,
      registerSensorFunction,
      unregisterSensorFunction,
      setGestureStateFunction,
      subscribeForKeyboardEventsFunction,
      unsubscribeFromKeyboardEventsFunction,
      maybeFlushUiUpdatesQueueFunction,
      attachPseudoSelectorFunction,
      detachPseudoSelectorFunction,
      obtainMountedViewPropsFunction,
      platformTransitionBackend,
  };
}

std::shared_ptr<css::CSSPlatformTransitionBackend> NativeProxy::makePlatformTransitionBackend() {
  if constexpr (!StaticFeatureFlags::getFlag("ANDROID_CSS_PLATFORM_TRANSITIONS")) {
    return nullptr;
  }
  // Not a NativeProxy member: this runs from the ctor's member-initializer list,
  // where a member would still be raw memory.
  auto easings = std::make_shared<CSSPlatformEasings>(
      bindThis(&NativeProxy::cssDefineEasing), bindThis(&NativeProxy::cssUndefineEasing));
  return std::make_shared<CSSPlatformTransitions>(
      bindThis(&NativeProxy::cssAnimateTransition), bindThis(&NativeProxy::cssRemoveTransition), std::move(easings));
}

void NativeProxy::invalidateCpp() {
  uiRuntime_.reset();
  // cleanup all animated sensors here, since the next line resets
  // the pointer and it will be too late after it
  reanimatedModuleProxy_->cleanupSensors();
  reanimatedModuleProxy_.reset();
  // Releases `javaPart_`, but only after the calls in flight on other threads return.
  strongThis_.reset();
}

} // namespace reanimated
