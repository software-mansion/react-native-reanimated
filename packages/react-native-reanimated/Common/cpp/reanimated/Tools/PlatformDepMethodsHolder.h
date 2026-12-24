#pragma once

#include <reanimated/CSS/core/CSSPlatformAnimationFactory.h>
#include <reanimated/CSS/core/transition/CSSPlatformTransitionBackend.h>
#include <reanimated/NativeAnimations/NativeAnimationHost.h>
#include <reanimated/PseudoStyles/PseudoSelector.h>

#include <folly/dynamic.h>
#include <jsi/jsi.h>
#include <reanimated/Compat/ReactNativeGraphics.h>
#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

using namespace facebook;
using namespace react;

namespace reanimated {

using UpdatePropsFunction = std::function<void(jsi::Runtime &rt, const jsi::Value &operations)>;
using ObtainPropFunction =
    std::function<jsi::Value(jsi::Runtime &rt, const jsi::Value &shadowNodeWrapper, const jsi::Value &propName)>;
using DispatchCommandFunction = std::function<void(
    jsi::Runtime &rt,
    const jsi::Value &shadowNodeValue,
    const jsi::Value &commandNameValue,
    const jsi::Value &argsValue)>;
using MeasureFunction = std::function<jsi::Value(jsi::Runtime &rt, const jsi::Value &shadowNodeValue)>;

using RequestRenderFunction = std::function<void(std::function<void(const double)>)>;
#ifdef ANDROID
using SynchronouslyUpdateUIPropsFunction = std::function<void(const std::vector<int> &, const std::vector<double> &)>;
#elif __APPLE__
using SynchronouslyUpdateUIPropsFunction = std::function<void(const int, const folly::dynamic &)>;
#endif // ANDROID
using PreserveMountedTagsFunction = std::function<std::optional<std::unique_ptr<int[]>>(std::vector<int> &)>;
using GetAnimationTimestampFunction = std::function<double(void)>;
// How far the running native layout tracks are behind the animation timestamp, in ms.
using GetNativeLayoutFrameLagFunction = std::function<double(void)>;

using ProgressLayoutAnimationFunction = std::function<void(jsi::Runtime &, int, jsi::Object)>;
using EndLayoutAnimationFunction = std::function<void(int, bool)>;

using IsSensorAvailableFunction = std::function<bool(int)>;
using RegisterSensorFunction = std::function<int(int, int, int, std::function<void(double[], int)>)>;
using UnregisterSensorFunction = std::function<void(int)>;
using SetGestureStateFunction = std::function<void(int, int)>;
using KeyboardEventSubscribeFunction = std::function<int(std::function<void(int, int)>, bool, bool)>;
using KeyboardEventUnsubscribeFunction = std::function<void(int)>;
using MaybeFlushUIUpdatesQueueFunction = std::function<void()>;

using ForceScreenSnapshotFunction = std::function<bool(Tag tag)>;
using ReleaseViewTransitionsFunction = std::function<void(std::vector<int> &tags, bool isBatchQueued)>;
using ReadMountedViewPropsFunction = std::function<Props::Shared(Tag tag)>;
// Shows the view with the given tag above everything in the window of the surface, or hides it for nullopt.
using SetSharedTransitionOverlayFunction = std::function<void(SurfaceId surfaceId, std::optional<Tag> tag)>;
// The platform can show a view outside the view of its React parent (e.g. in a presented view controller), so its
// origin relative to the root view of the surface comes from the platform. If settled, the origin and the transform
// are at the end of a running presentation, without the transforms of the presented view and its ancestors.
// A native view between a view and its React parent can move the view (e.g. the sheet of a bottom sheet). Then the
// origin and the transform are relative to the React parent, with the current values also if settled.
// A view out of the window is outside its React parent when the platform detached it from there, e.g. a hidden tab.
struct NativeViewPlacement {
  enum class Kind {
    InsideReactParent,
    MovedInsideReactParent,
    OffWindow,
    OffWindowOutsideReactParent,
    OutsideReactParent,
    DifferentWindow,
  };
  Kind kind;
  react::Point origin;
  react::Transform transform;
};
using NativeViewPlacementFunction =
    std::function<NativeViewPlacement(SurfaceId surfaceId, Tag tag, Tag parentTag, bool settled)>;
// True while a container view controller moves the view in a transition that the user does not drive.
using IsMovedByContainerTransitionFunction = std::function<bool(Tag tag)>;

// A view is mounted while it is attached to the window. The frame is in points, relative to the parent and without
// transforms. The background color is ARGB.
struct MountedViewProps {
  double x;
  double y;
  double width;
  double height;
  double opacity;
  int backgroundColor;
};
// Presented props are the ones on screen, which differ from the view's own while Core Animation animates it.
using ObtainMountedViewPropsFunction = std::function<std::optional<MountedViewProps>(Tag tag, bool presented)>;

using PlatformAttachPseudoSelectorFunction = std::function<void(Tag, PseudoSelector, std::function<void(bool)>)>;
using PlatformDetachPseudoSelectorFunction = std::function<void(Tag, PseudoSelector)>;

struct PlatformDepMethodsHolder {
  RequestRenderFunction requestRender;
#ifdef ANDROID
  PreserveMountedTagsFunction filterUnmountedTagsFunction;
  ReleaseViewTransitionsFunction releaseViewTransitionsFunction;
  GetNativeLayoutFrameLagFunction getNativeLayoutFrameLag;
#endif // ANDROID
#ifdef __APPLE__
  ForceScreenSnapshotFunction forceScreenSnapshotFunction;
  ReadMountedViewPropsFunction readMountedViewPropsFunction;
  SetSharedTransitionOverlayFunction setSharedTransitionOverlayFunction;
  NativeViewPlacementFunction nativeViewPlacementFunction;
  IsMovedByContainerTransitionFunction isMovedByContainerTransitionFunction;
#endif
  SynchronouslyUpdateUIPropsFunction synchronouslyUpdateUIPropsFunction;
  GetAnimationTimestampFunction getAnimationTimestamp;
  IsSensorAvailableFunction isSensorAvailable;
  RegisterSensorFunction registerSensor;
  UnregisterSensorFunction unregisterSensor;
  SetGestureStateFunction setGestureStateFunction;
  KeyboardEventSubscribeFunction subscribeForKeyboardEvents;
  KeyboardEventUnsubscribeFunction unsubscribeFromKeyboardEvents;
  MaybeFlushUIUpdatesQueueFunction maybeFlushUIUpdatesQueueFunction;
  PlatformAttachPseudoSelectorFunction attachPseudoSelector;
  PlatformDetachPseudoSelectorFunction detachPseudoSelector;
  ObtainMountedViewPropsFunction obtainMountedViewProps;
  // Optional and last, so a platform without them just omits them; null keeps
  // CSS transitions and animations on the C++ loop.
  std::shared_ptr<css::CSSPlatformTransitionBackend> platformTransitionBackend;
  // Null on a platform that plays no animation through the shared native boundary.
  std::shared_ptr<native_animation::NativeAnimationHost> nativeAnimationHost;
  std::shared_ptr<css::CSSPlatformAnimationFactory> platformAnimationFactory;
};

} // namespace reanimated
