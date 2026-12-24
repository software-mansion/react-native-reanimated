#pragma once

#include <reanimated/NativeAnimations/NativeAnimationRequest.h>
#include <reanimated/Tools/ContainerSizes.h>

#include <react/renderer/mounting/ShadowView.h>

#include <cstdint>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <variant>
#include <vector>

namespace reanimated::native_animation {

enum class TrackStopMode : uint8_t {
  /// The view shows its model value again.
  SettleToModel,
  /// The value on screen stays: the platform writes it to the model.
  KeepVisibleValue,
};

/// A command resolved against its mounted view. The platform creates it and is the only user of its state.
/// It lives inside one host operation and can refer to the request of that operation.
class MountedAnimation {
 public:
  virtual ~MountedAnimation() = default;

  /// Reads the start values. `interruptedTargets` are the request targets that replace an active track.
  /// Changes no model value and no playback.
  virtual std::optional<AnimationResultReason> prepare(const std::vector<AnimationTarget> &interruptedTargets) = 0;

  /// Cannot fail. Removes `replacedTracks` and starts playback in one platform transaction.
  virtual void start(const std::vector<TrackKey> &replacedTracks) = 0;

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  /// The time on the timelines of the tracks whose values the platform pass writes, where the platform has one.
  virtual std::optional<double> passTimestampMs() const {
    return std::nullopt;
  }
#endif
};

/// The reason is why the platform rejects the command.
using MountedAnimationResolution = std::variant<std::unique_ptr<MountedAnimation>, AnimationResultReason>;

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
/// One physical animation of the playback of a target.
struct PlaybackMember {
  /// The platform name of what the member animates.
  std::string property;
  /// The components of the value at the start and at the end of each segment.
  std::vector<std::vector<double>> values;
  /// The time of each value as a part of the duration of the member.
  std::vector<double> keyTimes;
};

/// The model and presentation values. For a transform, each has the 16 cells of the composed matrix.
/// On iOS the presentation matrix alone cannot show the order of the operations on screen.
struct TargetSample {
  std::vector<double> model;
  std::vector<double> presentation;
  /// The track of each command that has a physical playback on the view, for all targets.
  std::vector<TrackKey> playbacks;
  /// The members of the playback of the target, in the order in which the platform applies them.
  std::vector<PlaybackMember> members;
  /// The view is allowed to antialias its edges.
  bool edgeAntialiasing{false};
  /// On the clock of the trace events. The host sets it.
  double monotonicTimeMs{0};
};
#endif

enum class MountArrival : std::uint8_t {
  PlatformReports,
  /// The platform reports the mount only when the pull has something to mount.
  MayDispatchImmediately,
  /// The pull runs inside a mount, so its own mount comes with the next one.
  InNextDispatch,
};

struct PullMount {
  std::uint64_t number;
  MountArrival arrival;
};

/// The platform part of the host. All calls but `unsupportedTargetCause` and `playsSizeChange` are on the platform
/// UI thread.
class NativeAnimationPlatform {
 public:
  /// `animationTimeMs` is the animation clock of the frame of the last update of the track, where the platform has it.
  using TrackEndListener =
      std::function<void(const TrackKey &track, bool finished, std::optional<double> animationTimeMs)>;

  virtual ~NativeAnimationPlatform() = default;

  virtual void setTrackEndListener(TrackEndListener listener) = 0;

  /// The first clause that keeps the platform from playing the track (for example its timing kind), or from
  /// playing it on the host view of `view` (its component and props). None when the platform plays it. Reads no
  /// mounted state, so a client can ask before the mount.
  virtual std::optional<UnsupportedTargetCause> unsupportedTargetCause(
      const AnimationTrack &track,
      const facebook::react::ShadowView &view) = 0;
  virtual bool movesOnlyPlanarTransforms() const = 0;
  /// Apple compares all cells but `PERSPECTIVE_CELL`; Android compares all 16 cells.
  virtual bool endsAtMountedTransform(const facebook::react::Transform &end, const facebook::react::Transform &mounted)
      const = 0;
  /// The display refresh period in ms when the screen shows a new track some refreshes after its command, so a
  /// track that replaces a live track starts that many refreshes later and continues the replaced value until then.
  /// 0 when the track starts at its command.
  virtual double replacementLeadRefreshMs() const = 0;

  /// False when the platform cannot play a change of the frame size from `before` to `after`. Reads no mounted
  /// state, so a client can ask before it builds the tracks.
  virtual bool playsSizeChange(const facebook::react::ShadowView &before, const facebook::react::ShadowView &after) = 0;

  virtual bool isSurfaceRunning(SurfaceId surfaceId) = 0;
  /// True when the mounted view of the tag is in a window.
  virtual bool isInWindow(SurfaceId surfaceId, Tag tag) = 0;
  /// The mount of the current pull of the surface. None when the platform reports no mount for the pull. The client
  /// calls it one time at the start of each pull.
  virtual std::optional<PullMount> mountOfPull(SurfaceId surfaceId) = 0;
  /// A mount ended. A platform that can give the host view of a removed view to a new view removes the playback of
  /// each track whose view lost its host view. A track that the host does not stop then ends as a platform removal.
  virtual void viewsDidMount() {}
  /// Finds the mounted view, converts the tracks, and checks the model endpoints. Changes no state and reads
  /// no surface state.
  /// Surface state is the shadow tree, the tree registry, and the mounting coordinator; the mounted view and
  /// the platform's own records are not.
  virtual MountedAnimationResolution resolve(const AnimationRequest &request) = 0;
  /// A mount gave the model of the target of the active track `track` the value `value`.
  /// A platform whose view keeps its model value during a track does nothing.
  virtual void modelDidChange(const TrackKey &track, double value) = 0;

  /// Removes the physical track. The track end listener does not report a stopped track; each report with
  /// `finished == false` is thus a removal that the host did not ask for.
  virtual void stop(const TrackKey &track, TrackStopMode mode) = 0;

  /// Runs `operation` on the UI thread later, also when the caller is on that thread. The caller can
  /// thus hold a lock that the operation or a client callback takes.
  virtual void postToUIThread(std::function<void()> operation) = 0;

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  virtual std::optional<TargetSample> sample(Tag tag, AnimationTarget target) = 0;
  virtual ContainerSizes containerSizes() = 0;
#endif
};

} // namespace reanimated::native_animation
