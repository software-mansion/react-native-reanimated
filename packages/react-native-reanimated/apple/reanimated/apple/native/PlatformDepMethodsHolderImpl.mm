#import <reanimated/CSS/utils/platform.h>
#import <reanimated/Tools/FeatureFlags.h>
#import <reanimated/Tools/PlatformDepMethodsHolder.h>
#import <reanimated/apple/CSS/REACSSPlatformTransitions.h>
#import <reanimated/apple/READisplayLink.h>
#import <reanimated/apple/REANodesManager.h>
#import <reanimated/apple/REASharedTransitionOverlays.h>
#import <reanimated/apple/REASlowAnimations.h>
#import <reanimated/apple/REAUIView.h>
#import <reanimated/apple/RNGestureHandlerStateManager.h>
#import <reanimated/apple/keyboardObserver/REAKeyboardEventObserver.h>
#import <reanimated/apple/native/SetGestureState.h>
#import <reanimated/apple/pseudoSelectors/REAPseudoSelectorAttachQueue.h>
#import <reanimated/apple/sensor/ReanimatedSensorContainer.h>

#import <React/RCTAssert.h>
#import <React/RCTComponentViewProtocol.h>
#import <React/RCTComponentViewRegistry.h>
#import <React/RCTMountingManager.h>
#import <React/RCTViewComponentView.h>

#import <algorithm>
#import <cmath>
#import <memory>
#import <variant>

@protocol RNScreenViewOptionalProtocol <NSObject>
@required
- (void)setSnapshotAfterUpdates:(BOOL)snapshot;
@end

namespace reanimated {

using namespace facebook;
using namespace react;

SetGestureStateFunction makeSetGestureStateFunction(RCTModuleRegistry *moduleRegistry)
{
  id<RNGestureHandlerStateManager> gestureHandlerStateManager = nil;
  auto setGestureStateFunction = [gestureHandlerStateManager, moduleRegistry](int handlerTag, int newState) mutable {
    if (gestureHandlerStateManager == nil) {
      gestureHandlerStateManager = [moduleRegistry moduleForName:"RNGestureHandlerModule"];
    }
    setGestureState(gestureHandlerStateManager, handlerTag, newState);
  };
  return setGestureStateFunction;
}

RequestRenderFunction makeRequestRender(REANodesManager *nodesManager)
{
  // NOLINTNEXTLINE(performance-unnecessary-value-param)
  auto requestRender = [nodesManager](std::function<void(double)> onRender) {
    [nodesManager postOnAnimation:^(READisplayLink *displayLink) {
#if !TARGET_OS_OSX
      auto targetTimestamp = displayLink.targetTimestamp;
#else
      // TODO macOS targetTimestamp isn't available on macOS
      auto targetTimestamp = displayLink.timestamp + displayLink.duration;
#endif
      const double frameTimestamp = calculateTimestampWithSlowAnimations(targetTimestamp) * 1000;
      onRender(frameTimestamp);
    }];
  };

  return requestRender;
}

SynchronouslyUpdateUIPropsFunction makeSynchronouslyUpdateUIPropsFunction(REANodesManager *nodesManager)
{
  auto synchronouslyUpdateUIPropsFunction = [nodesManager](const int viewTag, const folly::dynamic &props) {
    [nodesManager synchronouslyUpdateUIProps:viewTag props:props];
  };
  return synchronouslyUpdateUIPropsFunction;
}

GetAnimationTimestampFunction makeGetAnimationTimestamp()
{
  auto getAnimationTimestamp = []() {
    return calculateTimestampWithSlowAnimations(CACurrentMediaTime()) * 1000;
  };
  return getAnimationTimestamp;
}

MaybeFlushUIUpdatesQueueFunction makeMaybeFlushUIUpdatesQueueFunction(REANodesManager *nodesManager)
{
  auto maybeFlushUIUpdatesQueueFunction = [nodesManager]() {
    [nodesManager maybeFlushUIUpdatesQueue];
  };
  return maybeFlushUIUpdatesQueueFunction;
}

IsSensorAvailableFunction makeIsSensorAvailableFunction(ReanimatedSensorContainer *reanimatedSensorContainer)
{
  auto isSensorAvailableFunction = [=](int sensorType) -> bool {
    return [reanimatedSensorContainer isSensorAvailable:(ReanimatedSensorType)sensorType];
  };
  return isSensorAvailableFunction;
}

RegisterSensorFunction makeRegisterSensorFunction(ReanimatedSensorContainer *reanimatedSensorContainer)
{
  auto registerSensorFunction = [=](int sensorType,
                                    int interval,
                                    int iosReferenceFrame,
                                    // NOLINTNEXTLINE(performance-unnecessary-value-param)
                                    std::function<void(double[], int)> setter) -> int {
    return [reanimatedSensorContainer
           registerSensor:(ReanimatedSensorType)sensorType
                 interval:interval
        iosReferenceFrame:iosReferenceFrame
                   setter:^(double *data, int orientationDegrees) { setter(data, orientationDegrees); }];
  };
  return registerSensorFunction;
}

UnregisterSensorFunction makeUnregisterSensorFunction(ReanimatedSensorContainer *reanimatedSensorContainer)
{
  auto unregisterSensorFunction = [=](int sensorId) {
    [reanimatedSensorContainer unregisterSensor:sensorId];
  };
  return unregisterSensorFunction;
}

KeyboardEventSubscribeFunction makeSubscribeForKeyboardEventsFunction(REAKeyboardEventObserver *keyboardObserver)
{
  auto subscribeForKeyboardEventsFunction =
      // NOLINTNEXTLINE(performance-unnecessary-value-param)
      [=](std::function<void(int keyboardState, int height)> keyboardEventDataUpdater,
          bool isStatusBarTranslucent,
          bool isNavigationBarTranslucent) {
        // ignore isStatusBarTranslucent and isNavigationBarTranslucent - those are Android only
        return [keyboardObserver subscribeForKeyboardEvents:^(int keyboardState, int height) {
          keyboardEventDataUpdater(keyboardState, height);
        }];
      };
  return subscribeForKeyboardEventsFunction;
}

KeyboardEventUnsubscribeFunction makeUnsubscribeFromKeyboardEventsFunction(REAKeyboardEventObserver *keyboardObserver)
{
  auto unsubscribeFromKeyboardEventsFunction = [=](int listenerId) {
    [keyboardObserver unsubscribeFromKeyboardEvents:listenerId];
  };
  return unsubscribeFromKeyboardEventsFunction;
}

namespace {

/// Drives CSS transitions through Core Animation on the view's layer.
class REACSSPlatformTransitionBackend : public css::CSSPlatformTransitionBackend {
 public:
  explicit REACSSPlatformTransitionBackend(REACSSPlatformTransitions *platformTransitions)
      : platformTransitions_(platformTransitions)
  {
  }

  bool canRoute(const std::string &propertyName, const css::EasingConfig &easing) const override
  {
    // TODO: border props snap when RN rasterizes the border (the view fails
    // useCoreAnimationBorderRendering); route them only when the layer draws them.
    // CAMediaTimingFunction carries only linear and cubic-bezier curves.
    return css::hasPlatformValueTraits(propertyName) &&
        (std::holds_alternative<css::LinearEasing>(easing) || std::holds_alternative<css::CubicBezierEasing>(easing));
  }

  bool startTransition(
      Tag viewTag,
      const std::string &propertyName,
      const css::PlatformValue &fromValue,
      const css::PlatformValue &toValue,
      double durationMs,
      double startTimestampMs,
      const css::EasingConfig &easing,
      bool persistent) override
  {
    return [platformTransitions_ startTransitionForTag:viewTag
                                          propertyName:propertyName
                                             fromValue:fromValue
                                               toValue:toValue
                                            durationMs:durationMs
                                      startTimestampMs:startTimestampMs
                                                easing:easing
                                            persistent:persistent];
  }

  void stopTransition(Tag viewTag, const std::string &propertyName) override
  {
    [platformTransitions_ stopTransitionForTag:viewTag propertyName:propertyName];
  }

 private:
  REACSSPlatformTransitions *platformTransitions_;
};

/// The one place that decides whether CSS transitions run on Core Animation.
std::shared_ptr<css::CSSPlatformTransitionBackend> makePlatformTransitionBackend(REANodesManager *nodesManager)
{
  if constexpr (!StaticFeatureFlags::getFlag("IOS_CSS_CORE_ANIMATION")) {
    return nullptr;
  }
  REACSSPlatformTransitions *platformTransitions =
      [[REACSSPlatformTransitions alloc] initWithSurfacePresenter:nodesManager.surfacePresenter];
  return std::make_shared<REACSSPlatformTransitionBackend>(platformTransitions);
}

} // namespace

ForceScreenSnapshotFunction makeForceScreenSnapshotFunction(REANodesManager *nodesManager)
{
  auto forceScreenSnapshot = [=](Tag tag) -> bool {
    RCTSurfacePresenter *surfacePresenter = nodesManager.surfacePresenter;
    RCTComponentViewRegistry *componentViewRegistry = surfacePresenter.mountingManager.componentViewRegistry;
    REAUIView<RCTComponentViewProtocol> *maybeRNSScreenView = [componentViewRegistry findComponentViewWithTag:tag];
    SEL setSnapshotAfterUpdatesSelector = @selector(setSnapshotAfterUpdates:);
    if ([maybeRNSScreenView respondsToSelector:setSnapshotAfterUpdatesSelector]) {
      [static_cast<id<RNScreenViewOptionalProtocol>>(maybeRNSScreenView) setSnapshotAfterUpdates:YES];
      return true;
    }
    return false;
  };
  return forceScreenSnapshot;
}

#if TARGET_OS_IOS
SetSharedTransitionOverlayFunction makeSetSharedTransitionOverlayFunction(REASharedTransitionOverlays *overlays)
{
  return [overlays](SurfaceId surfaceId, std::optional<Tag> tag) {
    if (tag) {
      [overlays showOverlayWithTag:*tag surfaceId:surfaceId];
    } else {
      [overlays hideOverlayForSurfaceId:surfaceId];
    }
  };
}

NativeViewPlacementFunction makeNativeViewPlacementFunction(REASharedTransitionOverlays *overlays)
{
  return [overlays](SurfaceId surfaceId, Tag tag, Tag parentTag, bool settled) {
    return [overlays placementOfViewWithTag:tag parentTag:parentTag surfaceId:surfaceId settled:settled];
  };
}

IsMovedByContainerTransitionFunction makeIsMovedByContainerTransitionFunction(REASharedTransitionOverlays *overlays)
{
  return [overlays](Tag tag) {
    return [overlays isViewWithTagMovedByContainerTransition:tag];
  };
}

IsModalTransitioningFunction makeIsModalTransitioningFunction(REASharedTransitionOverlays *overlays)
{
  return [overlays](SurfaceId surfaceId) {
    return [overlays isModalTransitioningOverSurface:surfaceId];
  };
}
#endif

ReadMountedViewPropsFunction makeReadMountedViewPropsFunction(REANodesManager *nodesManager)
{
  auto readMountedViewProps = [=](Tag tag) -> Props::Shared {
    RCTAssertMainQueue();
    RCTSurfacePresenter *surfacePresenter = nodesManager.surfacePresenter;
    RCTComponentViewRegistry *componentViewRegistry = surfacePresenter.mountingManager.componentViewRegistry;
    REAUIView<RCTComponentViewProtocol> *componentView = [componentViewRegistry findComponentViewWithTag:tag];
    // The default `props` getter of `UIView` asserts.
    if (![componentView isKindOfClass:[RCTViewComponentView class]]) {
      return nullptr;
    }
    return [componentView props];
  };
  return readMountedViewProps;
}

#if !TARGET_OS_OSX
static int argbFromCGColor(CGColorRef color)
{
  CGFloat red = 0;
  CGFloat green = 0;
  CGFloat blue = 0;
  CGFloat alpha = 0;
  if (color != nil) {
    [[UIColor colorWithCGColor:color] getRed:&red green:&green blue:&blue alpha:&alpha];
  }
  const auto channel = [](CGFloat value) {
    return static_cast<uint32_t>(std::lround(std::clamp(value, 0.0, 1.0) * 255));
  };
  return static_cast<int>(channel(alpha) << 24 | channel(red) << 16 | channel(green) << 8 | channel(blue));
}
#endif

ObtainMountedViewPropsFunction makeObtainMountedViewPropsFunction(REANodesManager *nodesManager)
{
  return [=](Tag tag, bool presented) -> std::optional<MountedViewProps> {
#if TARGET_OS_OSX
    return std::nullopt;
#else
    RCTComponentViewRegistry *componentViewRegistry =
        nodesManager.surfacePresenter.mountingManager.componentViewRegistry;
    REAUIView *view = [componentViewRegistry findComponentViewWithTag:tag];
    if (view == nil || view.window == nil) {
      return std::nullopt;
    }
    // A layer has no presentation layer until Core Animation renders it.
    CALayer *layer = presented ? (view.layer.presentationLayer ?: view.layer) : view.layer;
    const CGSize size = layer.bounds.size;
    const CGPoint anchor = layer.anchorPoint;
    return MountedViewProps{
        .x = layer.position.x - size.width * anchor.x,
        .y = layer.position.y - size.height * anchor.y,
        .width = size.width,
        .height = size.height,
        .opacity = layer.opacity,
        // React Native paints the background on an unanimated sublayer for non-circular corners and for
        // visible borders without clipping, and keeps its color in `backgroundColor`.
        .backgroundColor = argbFromCGColor(
            layer.backgroundColor
                ?: [view.backgroundColor resolvedColorWithTraitCollection:view.traitCollection].CGColor),
    };
#endif
  };
}

PlatformAttachPseudoSelectorFunction makeAttachPseudoSelectorFunction(REAPseudoSelectorAttachQueue *attachQueue)
{
  return [attachQueue](Tag tag, PseudoSelector selector, std::function<void(bool)> callback) {
    auto sharedCallback = std::make_shared<std::function<void(bool)>>(std::move(callback));
    dispatch_async(
        dispatch_get_main_queue(), ^{ [attachQueue attachTag:tag selector:selector sharedCallback:sharedCallback]; });
  };
}

PlatformDetachPseudoSelectorFunction makeDetachPseudoSelectorFunction(REAPseudoSelectorAttachQueue *attachQueue)
{
  return [attachQueue](Tag tag, PseudoSelector selector) {
    dispatch_async(dispatch_get_main_queue(), ^{ [attachQueue detachTag:tag selector:selector]; });
  };
}

PlatformDepMethodsHolder makePlatformDepMethodsHolder(
    RCTModuleRegistry *moduleRegistry,
    REANodesManager *nodesManager,
    REAKeyboardEventObserver *keyboardObserver)
{
  auto requestRender = makeRequestRender(nodesManager);

  auto forceScreenSnapshotFunction = makeForceScreenSnapshotFunction(nodesManager);

  auto readMountedViewPropsFunction = makeReadMountedViewPropsFunction(nodesManager);

  SetSharedTransitionOverlayFunction setSharedTransitionOverlayFunction;
  NativeViewPlacementFunction nativeViewPlacementFunction;
  IsMovedByContainerTransitionFunction isMovedByContainerTransitionFunction;
  IsModalTransitioningFunction isModalTransitioningFunction;
#if TARGET_OS_IOS
  if constexpr (StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    REASharedTransitionOverlays *sharedTransitionOverlays =
        [[REASharedTransitionOverlays alloc] initWithSurfacePresenter:nodesManager.surfacePresenter];
    setSharedTransitionOverlayFunction = makeSetSharedTransitionOverlayFunction(sharedTransitionOverlays);
    nativeViewPlacementFunction = makeNativeViewPlacementFunction(sharedTransitionOverlays);
    isMovedByContainerTransitionFunction = makeIsMovedByContainerTransitionFunction(sharedTransitionOverlays);
    isModalTransitioningFunction = makeIsModalTransitioningFunction(sharedTransitionOverlays);
  }
#endif

  auto synchronouslyUpdateUIPropsFunction = makeSynchronouslyUpdateUIPropsFunction(nodesManager);

  auto getAnimationTimestamp = makeGetAnimationTimestamp();

  ReanimatedSensorContainer *reanimatedSensorContainer = [[ReanimatedSensorContainer alloc] init];

  auto isSensorAvailableFunction = makeIsSensorAvailableFunction(reanimatedSensorContainer);

  auto registerSensorFunction = makeRegisterSensorFunction(reanimatedSensorContainer);

  auto unregisterSensorFunction = makeUnregisterSensorFunction(reanimatedSensorContainer);

  auto setGestureStateFunction = makeSetGestureStateFunction(moduleRegistry);

  auto subscribeForKeyboardEventsFunction = makeSubscribeForKeyboardEventsFunction(keyboardObserver);

  auto unsubscribeFromKeyboardEventsFunction = makeUnsubscribeFromKeyboardEventsFunction(keyboardObserver);

  auto maybeFlushUIUpdatesQueueFunction = makeMaybeFlushUIUpdatesQueueFunction(nodesManager);

  REAPseudoSelectorAttachQueue *attachQueue =
      [[REAPseudoSelectorAttachQueue alloc] initWithSurfacePresenter:nodesManager.surfacePresenter];
  auto attachPseudoSelectorFunction = makeAttachPseudoSelectorFunction(attachQueue);
  auto detachPseudoSelectorFunction = makeDetachPseudoSelectorFunction(attachQueue);

  auto obtainMountedViewPropsFunction = makeObtainMountedViewPropsFunction(nodesManager);

  auto platformTransitionBackend = makePlatformTransitionBackend(nodesManager);

  PlatformDepMethodsHolder platformDepMethodsHolder = {
      requestRender,
      forceScreenSnapshotFunction,
      readMountedViewPropsFunction,
      setSharedTransitionOverlayFunction,
      nativeViewPlacementFunction,
      isMovedByContainerTransitionFunction,
      isModalTransitioningFunction,
      synchronouslyUpdateUIPropsFunction,
      getAnimationTimestamp,
      isSensorAvailableFunction,
      registerSensorFunction,
      unregisterSensorFunction,
      setGestureStateFunction,
      subscribeForKeyboardEventsFunction,
      unsubscribeFromKeyboardEventsFunction,
      maybeFlushUIUpdatesQueueFunction,
      attachPseudoSelectorFunction,
      detachPseudoSelectorFunction,
      obtainMountedViewPropsFunction,
      platformTransitionBackend,
  };
  return platformDepMethodsHolder;
}

} // namespace reanimated
