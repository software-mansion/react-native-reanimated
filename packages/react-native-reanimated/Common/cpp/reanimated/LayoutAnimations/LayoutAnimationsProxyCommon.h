#pragma once

#include <jsi/jsi.h>
#include <react/renderer/componentregistry/ComponentDescriptorFactory.h>
#include <react/renderer/mounting/MountingOverrideDelegate.h>
#include <react/renderer/mounting/ShadowTree.h>
#include <react/renderer/mounting/ShadowView.h>
#include <react/renderer/uimanager/UIManager.h>
#include <reanimated/Compat/ReactNativeGraphics.h>
#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/Fabric/updates/UpdatesRegistry.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsManager.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsUtils.h>
#include <reanimated/NativeAnimations/NativeAnimationHost.h>
#include <reanimated/Tools/ContainerSizes.h>
#include <reanimated/Tools/PlatformDepMethodsHolder.h>

#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <unordered_map>
#include <unordered_set>
#include <variant>
#include <vector>

namespace reanimated {

// The opacity of the children of a shared transition carrier, as a factor of their own opacity.
struct ContentOpacityRange {
  double from;
  double to;
};

#ifdef ANDROID
// The last frame of an animation that sends only its changed props to the view. The raw props of the frame are
// `style` over the raw props of `base`.
struct SentFrame {
  Props::Shared base;
  folly::dynamic style;
  // False while the props of the current view hold only the props that the frame changed.
  bool holdsAllRawProps;
};
#endif

// The clip of a shared transition carrier moves with the carrier.
struct AncestorClipRange {
  AncestorClip from;
  AncestorClip to;
};

// Writes currentClip* and targetClip* to the values of a shared transition.
void setClipValues(jsi::Runtime &runtime, const jsi::Object &values, const AncestorClipRange &clip);

struct AnimatedClip {
  std::optional<Float> originX, originY, width, height, borderRadius;
};

struct AnimatedLayoutKeys {
  bool originX{}, originY{}, width{}, height{};

  static AnimatedLayoutKeys writtenBy(const Frame &frame) {
    return {
        .originX = frame.x.has_value(),
        .originY = frame.y.has_value(),
        .width = frame.width.has_value(),
        .height = frame.height.has_value(),
    };
  }
};

struct LayoutAnimation {
  // On Android, the props of currentView can hold only the props that the last frame changed. Read currentView with
  // LayoutAnimationsProxyCommon::currentViewOf.
  ShadowView finalView, currentView, startView;
  // The props that each frame starts from. When it is null, the frames start from the props of finalView.
  Props::Shared frameProps;
  Tag parentTag;
  std::optional<double> opacity;
  LayoutAnimationType type;
  std::shared_ptr<Serializable> config;
  react::Point frameOffset;
  // The scroll of the target since this start. A frame is the value of the worklet plus this offset.
  react::Point pathOffset;
  std::optional<double> contentOpacity;
  // A built-in timed shared transition interpolates the frame and the transform from startView to finalView.
  std::optional<double> geometryProgress;
#ifdef ANDROID
  std::optional<SentFrame> sentFrame;
#endif
  // A built-in timed shared transition moves its clip with geometryProgress.
  std::optional<double> clipProgress;
  // The values do not include pathOffset.
  AnimatedClip animatedClip;
  AnimatedLayoutKeys frameWrittenKeys;
  LayoutAnimation &operator=(const LayoutAnimation &other) = default;

  const Props::Shared &framePropsBase() const {
    return frameProps ? frameProps : finalView.props;
  }
};

// A queued start replaces a running or ended animation of the same view, so QUEUED comes first.
enum class LayoutAnimationPhase : std::uint8_t {
  NONE,
  QUEUED,
  RUNNING,
  ENDED,
};

struct ManagedLayoutAnimationStart {
  Tag tag;
  LayoutAnimationType type;
  ShadowView before, after;
  Props::Shared frameProps;
  Tag parentTag;
  std::optional<double> opacity;
  std::shared_ptr<Serializable> config;
  std::optional<ContentOpacityRange> contentOpacity;
  std::optional<AncestorClipRange> clip;
  // A shared transition content fade-in gets the target opacity of the view.
  bool isContentFadeIn = false;
  /// Has a value when the UI runtime already holds the result of the builder of `config`.
  std::optional<uint64_t> buildId;
  /// The leaves of the view that native tracks play at the build. A frame-driven start continues them.
  LiveLayoutLeaves liveLeaves;
  /// The keys that the last frame update wrote and in which `before` is off the pixel of its final view.
  AnimatedLayoutKeys animatedKeys;
};

struct ProgressLayoutAnimationStart {
  Tag tag;
  ShadowView before, after;
  Props::Shared frameProps;
  Tag parentTag;
  std::shared_ptr<Serializable> config;
};

struct QueuedCarrierStart {
  ShadowView *before;
  Props::Shared *frameProps;
};

struct LayoutAnimationCancellation {
  Tag tag;
  bool shouldStopManager;
};

using LayoutAnimationOperation =
    std::variant<ManagedLayoutAnimationStart, ProgressLayoutAnimationStart, LayoutAnimationCancellation>;

#ifdef ANDROID
using SynchronousPropsReader = std::function<folly::dynamic(Tag tag)>;
#endif

struct LayoutAnimationsProxyDependencies {
  std::shared_ptr<LayoutAnimationsManager> layoutAnimationsManager;
  SharedComponentDescriptorRegistry componentDescriptorRegistry;
  std::shared_ptr<const ContextContainer> contextContainer;
  jsi::Runtime &uiRuntime;
  std::weak_ptr<WorkletRuntime> uiRuntimeWeak;
  std::shared_ptr<UIScheduler> uiScheduler;
  std::shared_ptr<facebook::react::UIManager> uiManager;
  std::function<void(SurfaceId)> requestLayoutAnimationFlush;
  std::function<void(std::function<void()>)> scheduleOnNextUIFrame;
  std::function<std::optional<double>(Tag)> readSynchronousOpacity;
  std::shared_ptr<native_animation::NativeAnimationHost> nativeAnimationHost;
#ifdef ANDROID
  PreserveMountedTagsFunction filterUnmountedTagsFunction;
  ReleaseViewTransitionsFunction releaseViewTransitions;
  std::shared_ptr<facebook::react::CallInvoker> jsInvoker;
  SynchronousPropsReader readSynchronousProps;
#endif
#ifdef __APPLE__
  ForceScreenSnapshotFunction forceScreenSnapshot;
  ReadMountedViewPropsFunction readMountedViewProps;
  SetSharedTransitionOverlayFunction setSharedTransitionOverlay;
  NativeViewPlacementFunction nativeViewPlacement;
  IsMovedByContainerTransitionFunction isMovedByContainerTransition;
#endif
};

/// The time in which a thread runs a pull of a layout animations proxy. The mounting coordinator holds its
/// lock for the pull, so a commit of the same surface on that thread in that time cannot end.
class LayoutAnimationsPull final {
 public:
  LayoutAnimationsPull() {
    ++depth_;
  }
  ~LayoutAnimationsPull() {
    --depth_;
  }
  LayoutAnimationsPull(const LayoutAnimationsPull &) = delete;
  LayoutAnimationsPull &operator=(const LayoutAnimationsPull &) = delete;

  static bool isRunningOnThisThread() {
    return depth_ > 0;
  }

 private:
  inline static thread_local int depth_ = 0;
};

class LayoutAnimationsProxyCommon : public facebook::react::MountingOverrideDelegate,
                                    public std::enable_shared_from_this<LayoutAnimationsProxyCommon> {
 public:
  LayoutAnimationsProxyCommon(SurfaceId surfaceId, const LayoutAnimationsProxyDependencies &dependencies)
      : surfaceId_(surfaceId),
        layoutAnimationsManager_(dependencies.layoutAnimationsManager),
        contextContainer_(dependencies.contextContainer),
        componentDescriptorRegistry_(dependencies.componentDescriptorRegistry),
        uiRuntime_(dependencies.uiRuntime),
        uiScheduler_(dependencies.uiScheduler),
        uiManager_(dependencies.uiManager),
        requestLayoutAnimationFlush_(dependencies.requestLayoutAnimationFlush),
        readSynchronousOpacity_(dependencies.readSynchronousOpacity)
#ifdef ANDROID
        ,
        preserveMountedTags_(dependencies.filterUnmountedTagsFunction),
        jsInvoker_(dependencies.jsInvoker),
        readSynchronousProps_(dependencies.readSynchronousProps)
#endif
#ifdef __APPLE__
        ,
        readMountedViewProps_(dependencies.readMountedViewProps)
#endif
  {
  }
  virtual std::optional<facebook::react::SurfaceId>
  onTransitionProgress(int tag, double progress, bool isClosing, bool isGoingForward);
  virtual std::optional<facebook::react::SurfaceId> onGestureCancel(int tag);
  virtual void onSharedTransitionConfigured(const std::vector<Tag> & /*viewTags*/) {}
  // Keeps the shared transition config of a removed component while its view is still shown, e.g. while it exits.
  virtual bool deferSharedTransitionConfigRelease(Tag /*tag*/) {
    return false;
  }
  std::optional<SurfaceId> progressLayoutAnimation(int tag, const jsi::Object &newStyle) const;
  virtual std::optional<SurfaceId> endLayoutAnimation(int tag, bool shouldRemove) const = 0;
  virtual void startSurface(
      const facebook::react::ShadowTree &shadowTree,
      std::weak_ptr<const facebook::react::MountingOverrideDelegate> mountingOverrideDelegate);
  virtual void shadowTreeWillCommit(bool /*isSurfaceRemoval*/) {}
  /// The platform reports that the transactions of the pulls since the last report are on the host views.
  /// `reportedMount` is the number of the report when the platform numbers its reports. UI thread only.
  virtual void surfaceDidMount(std::optional<std::uint64_t> /*reportedMount*/) {}
  virtual void viewDidUnmount(Tag /*tag*/, int /*reanimatedId*/) const {}
  virtual void viewDidMountAgain(Tag /*tag*/) const {}
  virtual void surfaceDidUnmount();
  virtual void applySynchronousProps(const UpdatesBatch &updatesBatch, bool trackInLightTree) const;
  virtual void composeSynchronousProps(UpdatesBatch & /*updatesBatch*/) const {}
  ~LayoutAnimationsProxyCommon() override = default;

  void flushLayoutAnimationOperations() const;
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  /// The number of entries of each container of the proxy. It holds one lock at a time.
  virtual ContainerSizes containerSizes() const;
#endif

 protected:
  Props::Shared propsOfMountedView(const ShadowView &view) const;
  Props::Shared mergeSynchronousProps(const ShadowView &view, const folly::dynamic &props) const;
  bool hasLayoutAnimationRecords() const;
  void applySynchronousPropsToLayoutAnimation(Tag tag, const folly::dynamic &props) const;
  virtual void clearSurfaceState() const;
  void transferConfigFromNativeID(const std::string &nativeId, const int tag) const;
  void writeSharedTransitionGeometry(Tag tag, LayoutAnimation &animation) const;
  virtual void followTargetsPlacedNatively() const {}
  void moveLayoutAnimationPath(Tag tag, LayoutAnimation &animation, react::Point offset) const;
  void enqueueLayoutAnimation(ManagedLayoutAnimationStart start) const;
  void enqueueLayoutAnimation(ProgressLayoutAnimationStart start) const;
  void flushLayoutAnimationOperations(std::unique_lock<std::recursive_mutex> &lock) const;
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  /// The sizes of the containers of this class. The lock is held.
  ContainerSizes commonContainerSizes() const;
#endif
  /// The values that the builder of the layout animation gets for a view that shows `currentView`. The keys of
  /// `start.liveLeaves` and `start.animatedKeys` have animated values in `currentView`.
  jsi::Object
  layoutAnimationValues(const ManagedLayoutAnimationStart &start, const ShadowView &currentView, Rect window) const;
  /// The keys that the last frame update of a view, running or completed, wrote and in which its current view is
  /// off the pixel of its final view.
  AnimatedLayoutKeys animatedLayoutKeysOf(Tag tag) const;
  void cancelLayoutAnimation(Tag tag) const;
  void cancelAllLayoutAnimations() const;
  bool hasPendingLayoutAnimation(Tag tag) const;
  LayoutAnimationPhase layoutAnimationPhase(Tag tag) const;
  void updateLayoutAnimationTarget(
      Tag tag,
      const ShadowView &finalView,
      const Props::Shared &frameProps,
      const std::shared_ptr<Serializable> &config = nullptr,
      std::optional<ContentOpacityRange> contentOpacity = std::nullopt,
      std::optional<AncestorClipRange> clip = std::nullopt) const;
  std::shared_ptr<Serializable> getRetargetLayoutAnimationConfig(Tag tag) const;
  bool updateEnteringAnimationTarget(Tag tag, const ShadowView &finalView) const;
  std::optional<ShadowView> takeCompletedLayoutAnimationView(Tag tag) const;
  std::optional<ShadowView> layoutAnimationViewOnScreen(Tag tag) const;
  const ShadowView *queuedLayoutStartView(Tag tag) const;
  std::vector<QueuedCarrierStart> queuedCarrierStarts(Tag tag) const;
  std::optional<ShadowView> reparentLayoutAnimation(Tag tag, Tag parentTag) const;
  std::optional<ShadowView>
  reparentPendingLayoutAnimations(Tag tag, Tag parentTag, const ShadowView &newView, react::Point offset) const;
  void schedulePullOnNextFrame() const;
  void maybeUpdateWindowDimensions(const ShadowViewMutation &mutation) const;
  void cleanupCompletedAnimations(
      ShadowViewMutationList &mutations,
      const PropsParserContext &propsParserContext,
      const std::unordered_set<Tag> &preservedTags = {}) const;
  const ShadowView &currentViewOf(LayoutAnimation &animation) const;
  ShadowViewMutation frameUpdate(LayoutAnimation &animation, const UpdateValues &frame, bool sendsOnlyChangedProps)
      const;
  ShadowView cloneViewWithOpacity(
      const ShadowView &shadowView,
      double opacity,
      const PropsParserContext &propsParserContext) const;
  ShadowView cloneViewWithProps(
      const ShadowView &shadowView,
      folly::dynamic props,
      const PropsParserContext &propsParserContext) const;
  ShadowViewMutation createPropsUpdate(
      const ShadowView &oldView,
      const ShadowView &newView,
      Tag parentTag,
      const PropsParserContext &propsParserContext) const;
#ifdef ANDROID
  void scheduleCleanupPull() const;
#endif

  const SurfaceId surfaceId_;
  mutable std::recursive_mutex mutex;
  mutable std::unordered_map<Tag, UpdateValues> updateMap_;
  mutable Rect window_{0, 0};
  mutable std::unordered_map<Tag, LayoutAnimation> layoutAnimations_;
  // endLayoutAnimation runs outside pullTransaction on both platforms, so the state of an
  // animation that keeps its view must survive until a pull emits the final update.
  mutable std::unordered_map<Tag, LayoutAnimation> completedAnimations_;
  std::shared_ptr<LayoutAnimationsManager> layoutAnimationsManager_;
  std::shared_ptr<const ContextContainer> contextContainer_;
  SharedComponentDescriptorRegistry componentDescriptorRegistry_;
  jsi::Runtime &uiRuntime_;
  const std::shared_ptr<UIScheduler> uiScheduler_;
  std::shared_ptr<facebook::react::UIManager> uiManager_;
  std::function<void(SurfaceId)> requestLayoutAnimationFlush_;
  const std::function<std::optional<double>(Tag)> readSynchronousOpacity_;
#ifdef ANDROID
  PreserveMountedTagsFunction preserveMountedTags_;
  std::shared_ptr<facebook::react::CallInvoker> jsInvoker_;
  SynchronousPropsReader readSynchronousProps_;
#endif
#ifdef __APPLE__
  ReadMountedViewPropsFunction readMountedViewProps_;
#endif

 private:
  struct LayoutAnimationStop {
    Tag tag;
  };

  struct PreparedLayoutAnimationStart {
    ManagedLayoutAnimationStart start;
    Rect window;
    // The animations of the replaced start keep values without its pathOffset, so the new start cannot continue them.
    bool stopsReplacedAnimation;
  };
  using PreparedLayoutAnimationOperation =
      std::variant<PreparedLayoutAnimationStart, LayoutAnimationStop, std::monostate>;
#ifdef ANDROID
  struct OpacityRestoration {
    ShadowView shadowView;
    double opacity;
  };
#endif

  std::optional<SurfaceId> progressSharedTransitionGeometry(Tag tag, const jsi::Object &newStyle) const;
  void writeFrame(Tag tag, LayoutAnimation &animation, folly::dynamic props, const Frame &frame) const;
  UpdateValues frameValues(
      const LayoutAnimation &animation,
      const Props::Shared &base,
      folly::dynamic style,
      const Frame &frame,
      bool animatesOpacity) const;
  /// Gives the builds of the starts that it removes.
  std::vector<uint64_t> reconcileLayoutAnimationOperations(std::deque<LayoutAnimationOperation> &operations) const;
  // A start that waits keeps its place in the queue, and its animation time does not run yet.
  virtual bool defersLayoutAnimationStart(Tag /*tag*/) const {
    return false;
  }
  std::deque<LayoutAnimationOperation> takeDeferredLayoutAnimationStarts(
      std::deque<LayoutAnimationOperation> &operations) const;
  void requeueLayoutAnimationStarts(std::deque<LayoutAnimationOperation> starts) const;
  void flushLayoutAnimationOperationsLocked() const;
  std::optional<PreparedLayoutAnimationOperation> takeNextLayoutAnimationOperation(
      std::deque<LayoutAnimationOperation> &operations) const;
  ShadowView materializeLayoutAnimation(
      Tag tag,
      const ShadowView &before,
      const ShadowView &after,
      const Props::Shared &frameProps,
      Tag parentTag,
      std::optional<double> opacity,
      LayoutAnimationType type,
      const std::shared_ptr<Serializable> &config) const;
#ifdef ANDROID
  ShadowViewMutation changedPropsUpdate(LayoutAnimation &animation, const UpdateValues &frame, ShadowView newView)
      const;
  void resolveCurrentProps(LayoutAnimation &animation) const;
  Props::Shared frameProps(const LayoutAnimation &animation, const Props::Shared &base, const folly::dynamic &style)
      const;
  void restoreOpacityInShadowTree(std::vector<OpacityRestoration> restorations) const;
#endif

  struct PendingLayoutAnimation {
    LayoutAnimationType type;
    size_t operationIndex;
  };

  mutable std::deque<LayoutAnimationOperation> layoutAnimationOperations_;
  mutable std::unordered_map<Tag, PendingLayoutAnimation> pendingLayoutAnimations_;
};

// A proxy reads the updates registry with the proxy mutex held, so a thread that holds the registry lock must not
// enter a proxy.
void assertUpdatesRegistryUnlocked();

} // namespace reanimated
