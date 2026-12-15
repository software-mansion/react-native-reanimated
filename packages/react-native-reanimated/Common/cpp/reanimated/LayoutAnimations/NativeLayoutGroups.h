#pragma once

#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/NativeAnimations/NativeAnimationHost.h>

#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <unordered_map>
#include <vector>

namespace reanimated {

/// What the UI runtime must do with a layout animation build that plays natively.
struct NativeLayoutBuildEnd {
  uint64_t buildId;
  /// The result for the callback of the build. Absent when the end only releases the build.
  std::optional<bool> callbackResult;
  /// No track of the build plays, so the UI runtime can drop its graph.
  bool isReleased;
};

using NativeLayoutBuildEnds = std::vector<NativeLayoutBuildEnd>;

/// The layout client of the native animation host for one surface. Each view has at most one logical group:
/// the physical tracks that its current layout animation needs, and the build whose callback they complete.
/// The generation of a command is the id of its build. A build stays on the UI runtime until the host reports
/// the end of each of its tracks and its callback has its result.
class NativeLayoutGroups final : public native_animation::NativeAnimationClient {
 public:
  /// Gets the build ends that a host report causes. UI thread only.
  using BuildEndListener = std::function<void(NativeLayoutBuildEnds)>;

  NativeLayoutGroups(std::shared_ptr<native_animation::NativeAnimationHost> host, BuildEndListener onBuildsEnded);

  /// The request becomes the group of its view. The live and ended tracks of the old group that the request does
  /// not replace join it with their keys. Gives the end of the old group, whose callback result is `false`. `config` is
  /// the layout animation of the view that the request plays.
  std::optional<NativeLayoutBuildEnd> start(
      const native_animation::AnimationRequest &request,
      std::shared_ptr<worklets::Serializable> config);
  /// The tracks that the group of the view waits for.
  std::vector<native_animation::TrackKey> members(facebook::react::Tag tag);
  /// The tracks of the group of the view that reached their end. Their builds stay on the UI runtime while the
  /// group keeps them.
  std::vector<native_animation::TrackKey> endedMembers(facebook::react::Tag tag);
  /// False when the host cannot play a track of the group of `view` on that view any more
  /// (`NativeAnimationHost::canRealize`).
  bool canContinueOn(const facebook::react::ShadowView &view);
  /// The layout animation that the group of the view plays. Null when the view has no group.
  std::shared_ptr<worklets::Serializable> config(facebook::react::Tag tag);
  bool hasGroups();
  /// Stops each track of the group of the view. Gives the end of the group, whose callback result is `false`.
  std::optional<NativeLayoutBuildEnd> cancel(facebook::react::Tag tag);
  /// Ends all groups with `false` and releases all builds. The host stops the tracks when the surface closes.
  NativeLayoutBuildEnds clear();

  void onAnimationAdmitted(const native_animation::AnimationHandle &handle) override;
  void onTrackEnded(const native_animation::TrackKey &track, bool finished) override;
  void onAnimationEnded(const native_animation::AnimationHandle &handle, native_animation::AnimationResult result)
      override;

 private:
  struct Member {
    native_animation::TrackKey key;
    native_animation::AnimationTrack track;
  };

  struct Group {
    uint64_t buildId;
    std::shared_ptr<worklets::Serializable> config;
    std::vector<Member> members;
    std::vector<native_animation::TrackKey> endedMembers;
    /// The tracks that the command of the group stops at its admission. They play until then.
    std::vector<native_animation::TrackKey> replacedAtAdmission;
  };
  using GroupMap = std::unordered_map<facebook::react::Tag, Group>;

  /// The host or a group has one track less of the build. True when none is left. The lock is held.
  bool releaseTrack(uint64_t buildId);
  /// The group of the view of the command waits for the callback result of its build. The lock is held.
  bool waitsForCallback(const native_animation::AnimationHandle &handle) const;
  void releaseEndedMembers(const std::vector<native_animation::TrackKey> &endedMembers, NativeLayoutBuildEnds &ends);
  static std::vector<native_animation::TrackKey> keysOf(const std::vector<Member> &members);
  /// The end of a group that is no longer in `groups_`. The lock is held.
  NativeLayoutBuildEnd groupEnd(uint64_t buildId, bool callbackResult) const;
  /// Stops the tracks of the group and removes it. Gives its end. The lock is held.
  NativeLayoutBuildEnd fail(GroupMap::iterator groupIt);

  const std::shared_ptr<native_animation::NativeAnimationHost> host_;
  const BuildEndListener onBuildsEnded_;
  std::mutex mutex_;
  GroupMap groups_;
  /// For each build with such tracks, the number of its tracks with no end report from the host, and of its
  /// ended tracks in a group or in `removedEndedMembers_`.
  std::unordered_map<uint64_t, size_t> liveTrackCounts_;
  /// The ended tracks of the groups that were removed or replaced. They keep their builds until a later track end
  /// or command end report, so a start in the pull that removed them can still read them.
  std::vector<native_animation::TrackKey> removedEndedMembers_;
};

} // namespace reanimated
