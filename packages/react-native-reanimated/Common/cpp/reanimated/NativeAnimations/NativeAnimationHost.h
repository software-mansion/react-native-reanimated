#pragma once

#include <reanimated/NativeAnimations/NativeAnimationPlatform.h>
#include <reanimated/NativeAnimations/NativeAnimationTrace.h>

#include <cstdint>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <unordered_map>
#include <utility>
#include <variant>
#include <vector>

namespace reanimated::native_animation {

/// A start whose view has its final state on the host view.
struct MountedStart {
  AnimationRequest request;
  std::weak_ptr<NativeAnimationClient> client;
};

/// A stop of a command after a mount. The view shows its model value again
/// (`TrackStopMode::SettleToModel`), because the mount gave the model its value.
struct MountedStop {
  AnimationHandle handle;
};

/// The model value that the mount gave a target of a view with an active track on that target.
struct MountedModel {
  SurfaceId surfaceId;
  Tag tag;
  AnimationTarget target;
  double value;
};

using MountedOperation = std::variant<MountedStart, MountedStop, MountedModel>;

/// The shared playback boundary. It owns the records of active commands and tracks, resolves target
/// conflicts, and reports results. Any thread can call it; each operation but those of `runAfterMount` runs
/// later on the platform UI thread in call order, with no lock of the caller held.
class NativeAnimationHost final : public std::enable_shared_from_this<NativeAnimationHost> {
 public:
  static std::shared_ptr<NativeAnimationHost> create(std::shared_ptr<NativeAnimationPlatform> platform);

  void start(AnimationRequest request, std::weak_ptr<NativeAnimationClient> client);
  /// `NativeAnimationPlatform::viewsDidMount`. UI thread only, after each mount and before `runAfterMount`.
  void viewsDidMount();
  /// UI thread only, after a mount of the surface of the operations. A start needs a platform pass. Runs each
  /// operation before it returns, in order, so in the platform report of the mount the mounted state, each stop,
  /// and each playback reach the screen together. It does not wait for the queued operations and reads no
  /// surface state. The clients get their reports later, before the reports of the queued operations.
  void runAfterMount(const std::vector<MountedOperation> &operations);
  /// Any thread.
  void runInNextPass(std::function<void()> operation);
  /// True when the mounted view has the final state of the request. Platform pass only.
  bool isFinalStateMounted(const AnimationRequest &request) const;
  /// The static answer of the platform (`NativeAnimationPlatform::unsupportedTargetCause`). Any thread.
  std::optional<UnsupportedTargetCause> unsupportedTargetCause(
      const AnimationTrack &track,
      const facebook::react::ShadowView &view) const;
  /// The static answer of the platform (`NativeAnimationPlatform::playsSizeChange`). Any thread.
  bool movesOnlyPlanarTransforms() const;
  /// The static answer of the platform (`NativeAnimationPlatform::endsAtMountedTransform`). Any thread.
  bool endsAtMountedTransform(const facebook::react::Transform &end, const facebook::react::Transform &mounted) const;
  /// `NativeAnimationPlatform::replacementLeadRefreshMs`. UI thread only.
  double replacementLeadRefreshMs() const;

  bool playsSizeChange(const facebook::react::ShadowView &before, const facebook::react::ShadowView &after) const;
  /// True when the mounted view of the tag is in a window. UI thread only.
  bool isMountedInWindow(SurfaceId surfaceId, Tag tag) const;
  /// `NativeAnimationPlatform::mountOfPull`. UI thread only.
  std::optional<PullMount> mountOfPull(SurfaceId surfaceId) const;
  /// Stops every track that the command still owns, also after its result. Reports Cancelled when the
  /// command had no result.
  void cancel(const AnimationHandle &handle, TrackStopMode mode);
  /// Stops all work of the surface. Commands without a result report SurfaceDestroyed.
  void closeSurface(SurfaceId surfaceId);

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  void takeTrace(std::function<void(std::vector<TraceEvent>)> receiver);
  TraceRecorder &trace();
  void sampleTarget(Tag tag, AnimationTarget target, std::function<void(std::optional<TargetSample>)> receiver);
  /// Gives `receiver` the sizes of the containers of the host and of the platform, on the UI thread, after the
  /// operations that were queued before the call.
  void containerSizes(std::function<void(ContainerSizes)> receiver);
#endif

 private:
  struct Track {
    AnimationTarget target;
    EndpointPolicy endpointPolicy;
    /// A held track stays active after it reports its end.
    bool hasReportedEnd{false};
  };

  struct Command {
    std::weak_ptr<NativeAnimationClient> client;
    std::vector<Track> tracks;
    bool hasResult{false};
  };

  using Operation = std::function<void()>;
  using Deliveries = std::vector<std::function<void()>>;
  using CommandMap = std::unordered_map<AnimationHandle, Command, AnimationHandleHash>;

  explicit NativeAnimationHost(std::shared_ptr<NativeAnimationPlatform> platform);

  void enqueue(Operation operation);
  void post(std::deque<Operation> &queue, Operation operation);
  void drain();

  void runStart(const AnimationRequest &request, const std::weak_ptr<NativeAnimationClient> &client);
  void runMounted(const MountedStart &start, Deliveries &deliveries);
  void runMounted(const MountedStop &stop, Deliveries &deliveries);
  void runMounted(const MountedModel &model, Deliveries &deliveries);
  void
  admit(const AnimationRequest &request, const std::weak_ptr<NativeAnimationClient> &client, Deliveries &deliveries);
  void runCancel(const AnimationHandle &handle, TrackStopMode mode);
  void runCloseSurface(SurfaceId surfaceId);
  void onPlatformTrackEnded(const TrackKey &key, bool finished, std::optional<double> animationTimeMs);
  /// The command and the active track of `key`, if the host has them.
  std::optional<std::pair<CommandMap::iterator, std::vector<Track>::iterator>> findTrack(const TrackKey &key);
  void endTrack(
      const TrackKey &key,
      TrackEnd end,
      Deliveries &deliveries,
      std::optional<double> animationTimeMs = std::nullopt);

  std::optional<AnimationResultReason> validate(const AnimationRequest &request) const;
  std::vector<TrackKey> conflictingTracks(const AnimationRequest &request) const;
  /// `conflictHandle` is the other command of a conflict: the command that replaces the tracks, or the active
  /// command that keeps a target. The trace records it.
  void endWithoutAdmission(
      const AnimationHandle &handle,
      const std::weak_ptr<NativeAnimationClient> &client,
      AnimationResult result,
      Deliveries &deliveries,
      const AnimationHandle *conflictHandle = nullptr);
  void releaseReplacedTracks(
      const std::vector<TrackKey> &replacedTracks,
      const AnimationHandle &replacement,
      Deliveries &deliveries);
  void
  stopCommand(CommandMap::iterator commandIt, TrackStopMode mode, AnimationOutcome outcome, Deliveries &deliveries);
  void endCommand(
      const AnimationHandle &handle,
      Command &command,
      AnimationResult result,
      Deliveries &deliveries,
      const AnimationHandle *conflictHandle = nullptr);
  void reportTrackEnd(
      const std::weak_ptr<NativeAnimationClient> &client,
      Track &track,
      const TrackKey &key,
      TrackEnd end,
      Deliveries &deliveries,
      const AnimationHandle *conflictHandle = nullptr,
      std::optional<double> animationTimeMs = std::nullopt);
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  ContainerSizes ownContainerSizes();
#endif

  const std::shared_ptr<NativeAnimationPlatform> platform_;

  std::mutex queueMutex_;
  std::deque<Operation> queue_;
  /// The client reports of `runAfterMount`, in the order of its operations. They run before `queue_`.
  std::deque<Operation> mountReports_;

  CommandMap commands_;
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  TraceRecorder trace_;
#endif
};

} // namespace reanimated::native_animation
