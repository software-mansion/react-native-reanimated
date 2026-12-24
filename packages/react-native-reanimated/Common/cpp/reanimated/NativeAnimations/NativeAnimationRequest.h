#pragma once

#include <reanimated/NativeAnimations/NativeAnimationTrack.h>

#include <cstdint>
#include <vector>

namespace reanimated::native_animation {

/// Owns all of its data. It holds no JSI value and no platform object.
struct AnimationRequest {
  AnimationHandle handle;
  /// The time at which the tracks start, on the Reanimated animation clock. It can lie in the past.
  double originTimestampMs;
  std::vector<AnimationTrack> tracks;
  /// How far the frames of the platform animators are behind the animation clock, in ms. `originTimestampMs` has it
  /// already, so the platform subtracts it from the time of the pass that starts the tracks.
  double frameLagMs{0};
};

enum class AnimationOutcome : uint8_t {
  Finished,
  Cancelled,
  Interrupted,
  Rejected,
  SurfaceDestroyed,
};

enum class AnimationResultReason : uint8_t {
  None,
  InvalidPlan,
  StaleIdentity,
  TargetUnavailable,
  UnsupportedRealization,
  CurrentValueUnavailable,
  EndpointMismatch,
  OwnershipDenied,
  /// The platform removed the playback and the host did not ask for it.
  PlatformRemoved,
};

struct AnimationResult {
  AnimationOutcome outcome;
  AnimationResultReason reason{AnimationResultReason::None};
};

enum class TrackEnd : uint8_t {
  /// The track reached the end of its timeline.
  Finished,
  /// The host stopped the track.
  Stopped,
  /// The platform removed the playback and the host did not ask for it.
  PlatformRemoved,
};

/// A domain that starts commands. The host calls it on the platform UI thread after its own state change.
class NativeAnimationClient {
 public:
  virtual ~NativeAnimationClient() = default;

  /// Native playback started.
  virtual void onAnimationAdmitted(const AnimationHandle &handle) = 0;
  /// The one end of a physical track. `Finished`: the track reached the end of its timeline; a
  /// HoldWithoutCommit track stays on screen after it. `Stopped`: the host stopped the track.
  /// `PlatformRemoved`: the platform removed the playback and the host did not ask for it.
  /// If a stop or a replacement ends a command, its remaining tracks still report their ends here.
  virtual void onTrackEnded(const TrackKey &track, TrackEnd end) = 0;
  /// The one terminal result of a command. Rejected, and SurfaceDestroyed for a surface that does not
  /// run, mean that native playback did not start. The end of a held timeline alone does not end the command.
  virtual void onAnimationEnded(const AnimationHandle &handle, AnimationResult result) = 0;
};

} // namespace reanimated::native_animation
