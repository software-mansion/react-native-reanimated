#pragma once

#include <ReactCommon/CallInvokerHolder.h>
#include <fbjni/fbjni.h>
#include <jsi/jsi.h>
#include <react/fabric/JFabricUIManager.h>
#include <react/jni/WritableNativeMap.h>
#include <react/renderer/scheduler/Scheduler.h>
#include <reanimated/Compat/ReactNativeDebug.h>
#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/NativeModules/ReanimatedModuleProxy.h>
#include <reanimated/android/CSS/CSSPlatformTransitions.h>

#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace reanimated {

using namespace facebook;
using namespace facebook::jni;

class NativeProxy : public jni::HybridClass<NativeProxy>, public std::enable_shared_from_this<NativeProxy> {
 public:
  static auto constexpr kJavaDescriptor = "Lcom/swmansion/reanimated/NativeProxy;";
  static jni::local_ref<jhybriddata> initHybrid(
      jni::alias_ref<jhybridobject> jThis,
      jlong jsContext,
      jni::alias_ref<facebook::react::CallInvokerHolder::javaobject> jsCallInvokerHolder,
      jni::alias_ref<facebook::react::JFabricUIManager::javaobject> fabricUIManager);

  static void registerNatives();

  ~NativeProxy() override;

 private:
  friend HybridBase;
  jni::global_ref<NativeProxy::javaobject> javaPart_;
  /// The reference behind `weak_from_this()`. It does not own this object, the Java part does.
  /// It guards `javaPart_` instead: `invalidateCpp()` drops it, and `javaPart_` is released once
  /// the functions returned by `bindThis` that are running at that moment return. The UI runtime
  /// keeps those functions, so they can be called during and after `invalidateCpp()`.
  /// Declared after `javaPart_`, which its deleter releases, and before `reanimatedModuleProxy_`,
  /// whose initializer calls `bindThis`.
  std::shared_ptr<NativeProxy> strongThis_;
  jsi::Runtime *rnRuntime_;
  std::shared_ptr<worklets::WorkletRuntime> uiRuntime_;
  std::shared_ptr<ReanimatedModuleProxy> reanimatedModuleProxy_;
#ifndef NDEBUG
  void checkJavaVersion();
  void injectCppVersion();
#endif // NDEBUG
  // removed temporarily, event listener mechanism needs to be fixed on RN side
  // std::shared_ptr<facebook::react::Scheduler> reactScheduler_;
  // std::shared_ptr<EventListener> eventListener_;
  void installJSIBindings();
  std::optional<std::unique_ptr<int[]>> preserveMountedTags(std::vector<int> &tags);
  void releaseViewTransitions(std::vector<int> &tags, bool isBatchQueued);
  void setSharedTransitionOverlay(SurfaceId surfaceId, std::optional<Tag> tag);
  bool canShowSharedTransitionOverlay();
  std::optional<MountedViewProps> obtainMountedViewProps(Tag tag, bool presented);
  void synchronouslyUpdateUIProps(const std::vector<int> &intBuffer, const std::vector<double> &doubleBuffer);
  PlatformDepMethodsHolder getPlatformDependentMethods();

  double getAnimationTimestamp();
  bool isAnyHandlerWaitingForEvent(const std::string &eventName, const int emitterReactTag);
  void performOperations();
  bool performNonLayoutOperations();
  void flushDeferredOperations();
  bool isAnimationBackendEnabled();
  bool hasSynchronousWritesTracker();
  bool hasSharedElementTransitions();
  bool isMountingCoordinatorPullModelEnabled();
  void rewriteSynchronousProps();
  bool getIsReducedMotion();
  void requestRender(std::function<void(double)> onRender);
  void registerEventHandler();
  void maybeFlushUIUpdatesQueue();
  void setGestureState(int handlerTag, int newState);
  bool isSensorAvailable(int sensorType);
  int registerSensor(int sensorType, int interval, int iosReferenceFrame, std::function<void(double[], int)> setter);
  void unregisterSensor(int sensorId);
  int subscribeForKeyboardEvents(
      std::function<void(int, int)> callback,
      bool isStatusBarTranslucent,
      bool isNavigationBarTranslucent);
  void unsubscribeFromKeyboardEvents(int listenerId);
  void handleEvent(
      jni::alias_ref<JString> eventName,
      jint emitterReactTag,
      jni::alias_ref<react::WritableMap> event,
      jboolean isInsideEventDispatch);
  void deferPendingEventUpdates();
  void attachPseudoSelector(Tag tag, PseudoSelector selector, std::function<void(bool)> callback);
  void detachPseudoSelector(Tag tag, PseudoSelector selector);
  bool cssAnimateTransition(
      int viewTag,
      int propertyId,
      double fromValue,
      double toValue,
      double durationMs,
      double startTimestampMs,
      int easingId,
      bool persistent);
  void cssRemoveTransition(int viewTag, int propertyId);
  void cssDefineEasing(int easingId, int type, const std::vector<float> &pointsX, const std::vector<float> &pointsY);
  void cssUndefineEasing(int easingId);
  /// The one place that decides whether CSS transitions run on the platform.
  std::shared_ptr<css::CSSPlatformTransitionBackend> makePlatformTransitionBackend();

  /***
   * Wraps a method of `NativeProxy` in a function object holding a weak
   * reference to `this`
   * @tparam TReturn return type of passed method
   * @tparam TParams parameter types of passed method
   * @param methodPtr pointer to method to be wrapped
   * @return a function object with the same signature as the method. It calls
   * that method on `this` while `javaPart_` is held, and returns a default
   * value after `javaPart_` is released
   */
  template <class TReturn, class... TParams>
  std::function<TReturn(TParams...)> bindThis(TReturn (NativeProxy::*methodPtr)(TParams...)) {
    auto weakThis = weak_from_this();
    // Otherwise the function would never call the method.
    react_native_assert(!weakThis.expired() && "`bindThis` called before `strongThis_` is initialized");
    return [weakThis = std::move(weakThis), methodPtr](TParams &&...args) -> TReturn {
      const auto strongThis = weakThis.lock();
      if (!strongThis) {
        return TReturn();
      }
      return (strongThis.get()->*methodPtr)(std::forward<TParams>(args)...);
    };
  }

  template <class Signature>
  JMethod<Signature> getJniMethod(std::string const &methodName) {
    return javaPart_->getClass()->getMethod<Signature>(methodName.c_str());
  }

  explicit NativeProxy(
      jni::alias_ref<NativeProxy::jhybridobject> jThis,
      jsi::Runtime *rnRuntime,
      const std::shared_ptr<facebook::react::CallInvoker> &jsCallInvoker,
      jni::alias_ref<facebook::react::JFabricUIManager::javaobject> fabricUIManager,
      const std::shared_ptr<worklets::WorkletRuntime> &uiRuntime,
      const std::shared_ptr<worklets::UIScheduler> &uiScheduler);

  void invalidateCpp();
  void toggleSlowAnimationsOnUIRuntime();
};

} // namespace reanimated
