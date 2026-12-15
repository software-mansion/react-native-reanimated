#pragma once

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)

#include <reanimated/NativeAnimations/NativeAnimationRequest.h>

#include <cstdint>
#include <deque>
#include <mutex>
#include <optional>
#include <string_view>
#include <vector>

namespace reanimated::native_animation {

enum class TraceEventType : uint8_t {
  Received,
  Admitted,
  TrackStarted,
  TrackEnded,
  Ended,
  SurfaceClosed,
  /// Layout let the final state of the view mount and holds a start for the mount report.
  LayoutStartPending,
  /// The transaction of the pending start is on the host views.
  LayoutStartMounted,
  /// The first frame-driven update of a view after its native command is on the host views.
  FrameUpdateMounted,
  /// The layout client got the admission report.
  ClientAdmitted,
  /// The layout client got the result.
  ClientEnded,
  /// Layout keeps the animation of a build frame-driven. The event gives the reason.
  LayoutBuildFailed,
  /// Layout keeps an animation frame-driven before it has a build summary. `layoutStartRefusal` gives the reason.
  /// A refusal with no mounted target also has the result `Rejected` with `TargetUnavailable`.
  LayoutStartRefused,
  /// A layout animation build got the value of the key of a live track at the time of its batch.
  LayoutLeafCaptured,
  /// The mount report of the transaction ran its last host operation. Each event of the report is before it.
  LayoutMountReported,
  /// The platform reported the end of a track that the host no longer has: a stop or a replacement removed the
  /// track while the report was in the queue. No client gets a report.
  TrackEndIgnored,
};

struct TraceEvent {
  static constexpr uint8_t SchemaVersion = 1;

  uint8_t schemaVersion{SchemaVersion};
  uint64_t sequence{0};
  double monotonicTimeMs{0};
  TraceEventType event;
  AnimationHandle handle;
  std::optional<AnimationTarget> target;
  uint8_t objective{5};
  std::optional<EndpointPolicy> endpointPolicy;
  std::optional<bool> finished;
  /// Of a track end: the animation clock in ms of the frame of the last update of the track, where the platform
  /// gives it (Android).
  std::optional<double> animationTimeMs;
  std::optional<AnimationResult> result;
  std::optional<TrackBuildFailure> buildFailure;
  /// The clause of an `UnsupportedTarget` build failure.
  std::optional<UnsupportedTargetCause> targetCause;
  /// The name of the limit of a `ResourceLimit` build failure.
  std::optional<std::string_view> resourceLimit;
  /// The other command of a conflict: on an end of a replaced command, the command that replaces it; on an
  /// `OwnershipDenied` rejection, the first active command in conflict order that keeps a target.
  std::optional<AnimationHandle> conflictHandle;
  std::optional<int64_t> transactionNumber;
  /// The origin of the timelines of the request of a received command.
  std::optional<double> originTimestampMs;
  /// Of a track start: the time of the platform pass that writes the start value, where the platform gives it
  /// (Android).
  std::optional<double> passTimestampMs;
  /// Of a track start: the duration of the track, after its delay.
  std::optional<double> durationMs;
  /// The value of the layout animation key that a capture got.
  std::optional<double> leafValue;
  /// The name that the layout domain gives to the type of the animation of a pending start, a refused start,
  /// or a build failure.
  std::optional<std::string_view> layoutAnimationType;
  /// The name that the layout domain gives to the reason of a refused start.
  std::optional<std::string_view> layoutStartRefusal;
};

std::string_view toString(TraceEventType event);
std::string_view toString(AnimationOwner owner);
std::string_view toString(AnimationTarget target);
std::optional<AnimationTarget> targetFromString(std::string_view name);
std::string_view toString(EndpointPolicy policy);
std::string_view toString(AnimationOutcome outcome);
std::string_view toString(AnimationResultReason reason);
std::string_view toString(TrackBuildFailure failure);
std::string_view toString(UnsupportedTargetCause cause);

/// Development record of lifecycle facts. Each layer records its own events at the point where the fact
/// occurs. It keeps the newest events. Any thread.
class TraceRecorder {
 public:
  static double now();

  void record(TraceEvent event);
  std::vector<TraceEvent> take();

 private:
  static constexpr size_t Capacity = 1024;

  std::mutex mutex_;
  std::deque<TraceEvent> events_;
  uint64_t sequence_{0};
};

} // namespace reanimated::native_animation

#endif // !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
