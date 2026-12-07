#pragma once

#include <jsi/jsi.h>
#include <react/renderer/componentregistry/ComponentDescriptorFactory.h>
#include <react/renderer/graphics/Point.h>
#include <react/renderer/mounting/MountingOverrideDelegate.h>
#include <react/renderer/mounting/ShadowTree.h>
#include <react/renderer/mounting/ShadowView.h>
#include <react/renderer/uimanager/UIManager.h>
#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/Fabric/updates/UpdatesRegistry.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsManager.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsUtils.h>
#include <reanimated/NativeAnimations/NativeAnimationHost.h>
#include <reanimated/Tools/ContainerSizes.h>
#include <reanimated/Tools/PlatformDepMethodsHolder.h>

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
  ShadowView finalView, currentView, startView;
  Tag parentTag;
  std::optional<double> opacity;
  LayoutAnimationType type;
  std::shared_ptr<Serializable> config;
  react::Point frameOffset;
  AnimatedLayoutKeys frameWrittenKeys;
  LayoutAnimation &operator=(const LayoutAnimation &other) = default;
};

struct ManagedLayoutAnimationStart {
  Tag tag;
  LayoutAnimationType type;
  ShadowView before, after;
  Tag parentTag;
  std::optional<double> opacity;
  std::shared_ptr<Serializable> config;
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
  Tag parentTag;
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
  std::shared_ptr<UIScheduler> uiScheduler;
  std::shared_ptr<facebook::react::UIManager> uiManager;
  std::function<void(SurfaceId)> requestLayoutAnimationFlush;
  std::shared_ptr<native_animation::NativeAnimationHost> nativeAnimationHost;
#ifdef ANDROID
  PreserveMountedTagsFunction filterUnmountedTagsFunction;
  std::shared_ptr<facebook::react::CallInvoker> jsInvoker;
  SynchronousPropsReader readSynchronousProps;
#endif
#ifdef __APPLE__
  ForceScreenSnapshotFunction forceScreenSnapshot;
  ReadMountedViewPropsFunction readMountedViewProps;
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
        requestLayoutAnimationFlush_(dependencies.requestLayoutAnimationFlush)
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
  std::optional<SurfaceId> progressLayoutAnimation(int tag, const jsi::Object &newStyle);
  virtual std::optional<SurfaceId> endLayoutAnimation(int tag, bool shouldRemove) = 0;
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
  void enqueueLayoutAnimation(ManagedLayoutAnimationStart start) const;
  void enqueueLayoutAnimation(ProgressLayoutAnimationStart start) const;
  void flushLayoutAnimationOperations(std::unique_lock<std::recursive_mutex> &lock) const;
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  /// The sizes of the containers of this class. The lock is held.
  ContainerSizes commonContainerSizes() const;
#endif
  /// The values that the builder of the layout animation gets for a view that shows `current`. The keys of
  /// `liveLeaves` and `animatedKeys` have animated values in `current`.
  jsi::Object layoutAnimationValues(
      LayoutAnimationType type,
      const ShadowView &currentView,
      const ShadowView &targetView,
      Rect window,
      const LiveLayoutLeaves &liveLeaves,
      const AnimatedLayoutKeys &animatedKeys) const;
  /// The keys that the last frame update of a view, running or completed, wrote and in which its current view is
  /// off the pixel of its final view.
  AnimatedLayoutKeys animatedLayoutKeysOf(Tag tag) const;
  void cancelLayoutAnimation(Tag tag) const;
  void cancelAllLayoutAnimations() const;
  bool hasPendingLayoutAnimation(Tag tag) const;
  void updateLayoutAnimationTarget(
      Tag tag,
      const ShadowView &finalView,
      const std::shared_ptr<Serializable> &config = nullptr) const;
  std::shared_ptr<Serializable> getRetargetLayoutAnimationConfig(Tag tag) const;
  bool updateEnteringAnimationTarget(Tag tag, const ShadowView &finalView) const;
  std::optional<ShadowView> takeCompletedLayoutAnimationView(Tag tag) const;
  std::optional<ShadowView> reparentLayoutAnimation(Tag tag, Tag parentTag) const;
  std::optional<ShadowView>
  reparentPendingLayoutAnimations(Tag tag, Tag parentTag, const ShadowView &newView, react::Point offset) const;
  void schedulePullOnNextFrame() const;
  void maybeUpdateWindowDimensions(const ShadowViewMutation &mutation) const;
  void cleanupCompletedAnimations(
      ShadowViewMutationList &mutations,
      const PropsParserContext &propsParserContext,
      const std::unordered_set<Tag> &preservedTags = {}) const;
  ShadowView cloneViewWithOpacity(
      const ShadowView &shadowView,
      double opacity,
      const PropsParserContext &propsParserContext) const;
  ShadowView cloneViewWithProps(
      const ShadowView &shadowView,
      folly::dynamic props,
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
  };
  using PreparedLayoutAnimationOperation =
      std::variant<PreparedLayoutAnimationStart, LayoutAnimationStop, std::monostate>;
#ifdef ANDROID
  struct OpacityRestoration {
    ShadowView shadowView;
    double opacity;
  };
#endif

  /// Removes the operations that a later cancellation of their view makes void. Gives the builds of the
  /// removed starts.
  std::vector<uint64_t> reconcileLayoutAnimationOperations(std::deque<LayoutAnimationOperation> &operations) const;
  void flushLayoutAnimationOperationsLocked() const;
  std::optional<PreparedLayoutAnimationOperation> takeNextLayoutAnimationOperation(
      std::deque<LayoutAnimationOperation> &operations) const;
  ShadowView materializeLayoutAnimation(
      Tag tag,
      const ShadowView &before,
      const ShadowView &after,
      Tag parentTag,
      std::optional<double> opacity,
      LayoutAnimationType type,
      const std::shared_ptr<Serializable> &config) const;
#ifdef ANDROID
  void restoreOpacityInShadowTree(std::vector<OpacityRestoration> restorations) const;
#endif

  struct PendingLayoutAnimation {
    LayoutAnimationType type;
    size_t operationIndex;
  };

  mutable std::deque<LayoutAnimationOperation> layoutAnimationOperations_;
  mutable std::unordered_map<Tag, PendingLayoutAnimation> pendingLayoutAnimations_;
};

} // namespace reanimated
