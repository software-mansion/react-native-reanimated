#include <reanimated/LayoutAnimations/NativeLayoutGroups.h>
#include <reanimated/LayoutAnimations/NativeLayoutTracks.h>
#include <reanimated/Tools/ReanimatedSystraceSection.h>

#include <algorithm>
#include <iterator>
#include <utility>

namespace reanimated {

using namespace native_animation;

NativeLayoutBuildEnd buildRelease(const uint64_t buildId) {
  return {
      .buildId = buildId,
      .callbackResult = std::nullopt,
      .isReleased = true,
      .exitedTag = std::nullopt,
      .frameDriverHandover = std::nullopt};
}

NativeLayoutBuildEnd cancelledBuild(const uint64_t buildId) {
  auto end = buildRelease(buildId);
  end.callbackResult = false;
  return end;
}

namespace {

bool replacesTarget(const std::vector<AnimationTrack> &tracks, const TrackKey &member) {
  return std::ranges::any_of(
      tracks, [&member](const AnimationTrack &track) { return targetsOverlap(track.target, member.target); });
}

void appendHandles(std::vector<AnimationHandle> &handles, const std::vector<TrackKey> &tracks) {
  for (const auto &track : tracks) {
    if (std::ranges::find(handles, track.handle) == handles.end()) {
      handles.push_back(track.handle);
    }
  }
}

} // namespace

NativeLayoutGroups::NativeLayoutGroups(std::shared_ptr<NativeAnimationHost> host, BuildEndListener onBuildsEnded)
    : host_(std::move(host)), onBuildsEnded_(std::move(onBuildsEnded)) {}

std::optional<NativeLayoutBuildEnd> NativeLayoutGroups::start(
    const AnimationRequest &request,
    const LayoutAnimationType type,
    std::shared_ptr<worklets::Serializable> config) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto tag = request.handle.tag;
  Group group{
      .buildId = request.handle.generation,
      .type = type,
      .config = std::move(config),
      .hasCallbackResult = false,
      .members = {},
      .replacedAtAdmission = {},
      .originOffset = {}};
  group.members.reserve(request.tracks.size());
  std::optional<NativeLayoutBuildEnd> oldGroupEnd;

  if (const auto oldGroupIt = groups_.find(tag); oldGroupIt != groups_.end()) {
    auto &oldGroup = oldGroupIt->second;
    oldGroupEnd = groupEnd(tag, oldGroup, false);
    group.replacedAtAdmission = std::move(oldGroup.replacedAtAdmission);
    group.originOffset = oldGroup.originOffset;
    for (const auto &member : oldGroup.members) {
      if (replacesTarget(request.tracks, member.key)) {
        group.replacedAtAdmission.push_back(member.key);
      } else {
        group.members.push_back(member);
      }
    }
    for (const auto &member : oldGroup.endedMembers) {
      (replacesTarget(request.tracks, member.key) || type == LayoutAnimationType::EXITING ? removedEndedMembers_
                                                                                          : group.endedMembers)
          .push_back(member);
    }
  }

  for (const auto &track : request.tracks) {
    group.members.push_back({.key = {request.handle, track.target}, .track = track, .isHeld = false});
    if (track.target == AnimationTarget::PositionX) {
      group.originOffset.x = 0;
    } else if (track.target == AnimationTarget::PositionY) {
      group.originOffset.y = 0;
    }
  }
  liveTrackCounts_.insert_or_assign(group.buildId, request.tracks.size());
  groups_.insert_or_assign(tag, std::move(group));
  return oldGroupEnd;
}

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
ContainerSizes NativeLayoutGroups::containerSizes() {
  const std::lock_guard<std::mutex> lock(mutex_);
  std::size_t members = 0;
  std::size_t replacedAtAdmission = 0;
  for (const auto &[_, group] : groups_) {
    members += group.members.size();
    replacedAtAdmission += group.replacedAtAdmission.size();
  }
  return {
      {"groups", groups_.size()},
      {"members", members},
      {"replacedAtAdmission", replacedAtAdmission},
      {"liveTrackCounts", liveTrackCounts_.size()}};
}
#endif

std::vector<TrackKey> NativeLayoutGroups::members(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? std::vector<TrackKey>{} : keysOf(groupIt->second.members);
}

std::vector<TrackKey> NativeLayoutGroups::endedMembers(const facebook::react::ShadowView &view) {
  const std::lock_guard<std::mutex> lock(mutex_);
  std::vector<TrackKey> keys;
  if (const auto groupIt = groups_.find(view.tag); groupIt != groups_.end()) {
    for (const auto &member : groupIt->second.endedMembers) {
      if (endsAtMountedValue(member.track, view, *host_)) {
        keys.push_back(member.key);
      }
    }
  }
  return keys;
}

bool NativeLayoutGroups::canContinueOn(
    const facebook::react::ShadowView &view,
    const std::vector<AnimationTrack> &replacements) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(view.tag);
  return groupIt == groups_.end() || std::ranges::all_of(groupIt->second.members, [&](const Member &member) {
           return replacesTarget(replacements, member.key) || !host_->unsupportedTargetCause(member.track, view);
         });
}

std::shared_ptr<worklets::Serializable> NativeLayoutGroups::retargetConfig(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  const bool isLayoutGroup = groupIt != groups_.end() && groupIt->second.type == LayoutAnimationType::LAYOUT;
  return isLayoutGroup ? groupIt->second.config : nullptr;
}

bool NativeLayoutGroups::hasGroups() {
  const std::lock_guard<std::mutex> lock(mutex_);
  return !groups_.empty();
}

void NativeLayoutGroups::moveOrigin(const Tag tag, const facebook::react::Point offset) {
  const std::lock_guard<std::mutex> lock(mutex_);
  if (const auto groupIt = groups_.find(tag); groupIt != groups_.end()) {
    groupIt->second.originOffset += offset;
  }
}

facebook::react::Point NativeLayoutGroups::originOffset(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? facebook::react::Point{} : groupIt->second.originOffset;
}

std::optional<NativeLayoutGroupCancel> NativeLayoutGroups::cancel(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? std::nullopt : std::optional(remove(groupIt));
}

std::optional<NativeLayoutGroupCancel> NativeLayoutGroups::cancelForFrameDriver(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? std::nullopt : std::optional(removeForFrameDriver(groupIt));
}

NativeLayoutBuildEnds NativeLayoutGroups::clear() {
  ReanimatedSystraceSection section("NativeLayoutGroups::clear");
  const std::lock_guard<std::mutex> lock(mutex_);
  NativeLayoutBuildEnds ends;
  for (const auto &[tag, group] : groups_) {
    liveTrackCounts_.erase(group.buildId);
    ends.push_back(groupEnd(tag, group, false));
  }
  groups_.clear();
  for (const auto &[buildId, liveTrackCount] : liveTrackCounts_) {
    ends.push_back(buildRelease(buildId));
  }
  liveTrackCounts_.clear();
  removedEndedMembers_.clear();
  return ends;
}

void NativeLayoutGroups::onAnimationAdmitted(const AnimationHandle &handle) {
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  host_->trace().record({.event = TraceEventType::ClientAdmitted, .handle = handle});
#endif
  const std::lock_guard<std::mutex> lock(mutex_);
  if (const auto groupIt = groups_.find(handle.tag);
      groupIt != groups_.end() && groupIt->second.buildId == handle.generation) {
    groupIt->second.replacedAtAdmission.clear();
  }
}

void NativeLayoutGroups::onTrackEnded(const TrackKey &track, const TrackEnd end) {
  ReanimatedSystraceSection section("NativeLayoutGroups::onTrackEnded");
  NativeLayoutBuildEnds ends;
  {
    const std::lock_guard<std::mutex> lock(mutex_);
    const auto buildId = track.handle.generation;
    const auto groupIt = groups_.find(track.handle.tag);
    auto *member = groupIt == groups_.end() ? nullptr : memberOf(groupIt->second, track);
    const bool finished = end == TrackEnd::Finished;
    const bool isHeld =
        finished && member != nullptr && member->track.endpointPolicy == EndpointPolicy::HoldWithoutCommit;
    const bool becomesEndedMember =
        finished && member != nullptr && !isHeld && groupIt->second.type != LayoutAnimationType::EXITING;

    if (isHeld) {
      member->isHeld = true;
    } else if (!becomesEndedMember) {
      if (releaseTrack(buildId) && !waitsForCallback(track.handle)) {
        ends.push_back(buildRelease(buildId));
      }
    }
    if (member != nullptr && !finished) {
      // The frame driver can play an animation on a view that left its window.
      ends.push_back(stop(end == TrackEnd::PlatformRemoved ? removeForFrameDriver(groupIt) : remove(groupIt)));
    } else if (member != nullptr) {
      if (becomesEndedMember) {
        groupIt->second.endedMembers.push_back(*member);
      }
      if (!isHeld) {
        std::erase_if(groupIt->second.members, [&track](const Member &each) { return each.key == track; });
      }
      if (groupIt->second.members.empty()) {
        releaseEndedMembers(std::exchange(groupIt->second.endedMembers, {}), ends);
      }
      if (const auto end = finishIfPlayed(groupIt)) {
        ends.push_back(*end);
      }
    }
    releaseEndedMembers(std::exchange(removedEndedMembers_, {}), ends);
  }
  if (!ends.empty()) {
    onBuildsEnded_(std::move(ends));
  }
}

void NativeLayoutGroups::onAnimationEnded(const AnimationHandle &handle, const AnimationResult result) {
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  host_->trace().record({.event = TraceEventType::ClientEnded, .handle = handle, .result = result});
#endif
  // The track reports give every other result of an admitted command.
  if (result.outcome != AnimationOutcome::Rejected && result.outcome != AnimationOutcome::SurfaceDestroyed) {
    return;
  }
  NativeLayoutBuildEnds ends;
  {
    const std::lock_guard<std::mutex> lock(mutex_);
    // No track of a command without admission started, so no track report comes.
    if (liveTrackCounts_.erase(handle.generation) == 0) {
      return;
    }
    const auto groupIt = groups_.find(handle.tag);
    const auto needsCommand = [&handle](const Group &group) {
      return std::ranges::any_of(
          group.members, [&handle](const Member &member) { return member.key.handle == handle; });
    };
    if (!waitsForCallback(handle)) {
      ends.push_back(buildRelease(handle.generation));
    }
    if (groupIt != groups_.end() && needsCommand(groupIt->second)) {
      ends.push_back(stop(remove(groupIt)));
    }
    releaseEndedMembers(std::exchange(removedEndedMembers_, {}), ends);
  }
  if (!ends.empty()) {
    onBuildsEnded_(std::move(ends));
  }
}

bool NativeLayoutGroups::waitsForCallback(const AnimationHandle &handle) const {
  const auto groupIt = groups_.find(handle.tag);
  return groupIt != groups_.end() && groupIt->second.buildId == handle.generation;
}

void NativeLayoutGroups::releaseEndedMembers(const std::vector<Member> &endedMembers, NativeLayoutBuildEnds &ends) {
  for (const auto &member : endedMembers) {
    if (releaseTrack(member.key.handle.generation) && !waitsForCallback(member.key.handle)) {
      ends.push_back(buildRelease(member.key.handle.generation));
    }
  }
}

NativeLayoutGroups::Member *NativeLayoutGroups::memberOf(Group &group, const TrackKey &track) {
  const auto memberIt = std::ranges::find(group.members, track, &Member::key);
  return memberIt == group.members.end() ? nullptr : &*memberIt;
}

std::vector<TrackKey> NativeLayoutGroups::keysOf(const std::vector<Member> &members) {
  std::vector<TrackKey> keys;
  keys.reserve(members.size());
  for (const auto &member : members) {
    keys.push_back(member.key);
  }
  return keys;
}

NativeLayoutBuildEnd NativeLayoutGroups::groupEnd(const Tag tag, const Group &group, const bool callbackResult) const {
  const bool isReleased = !liveTrackCounts_.contains(group.buildId);
  if (group.hasCallbackResult) {
    return {
        .buildId = group.buildId,
        .callbackResult = std::nullopt,
        .isReleased = isReleased,
        .exitedTag = std::nullopt,
        .frameDriverHandover = std::nullopt};
  }
  return {
      .buildId = group.buildId,
      .callbackResult = callbackResult,
      .isReleased = isReleased,
      .exitedTag = group.type == LayoutAnimationType::EXITING ? std::optional(tag) : std::nullopt,
      .frameDriverHandover = std::nullopt};
}

std::optional<NativeLayoutBuildEnd> NativeLayoutGroups::finishIfPlayed(const GroupMap::iterator groupIt) {
  auto &group = groupIt->second;
  if (group.hasCallbackResult || !std::ranges::all_of(group.members, &Member::isHeld)) {
    return std::nullopt;
  }
  auto end = groupEnd(groupIt->first, group, true);
  if (group.members.empty()) {
    groups_.erase(groupIt);
  } else {
    group.hasCallbackResult = true;
  }
  return end;
}

NativeLayoutGroupCancel NativeLayoutGroups::remove(const GroupMap::iterator groupIt) {
  const auto tag = groupIt->first;
  const auto group = std::move(groupIt->second);
  groups_.erase(groupIt);
  std::ranges::copy(group.endedMembers, std::back_inserter(removedEndedMembers_));

  std::vector<AnimationHandle> commandsToStop;
  appendHandles(commandsToStop, keysOf(group.members));
  appendHandles(commandsToStop, group.replacedAtAdmission);
  // The host reports the end of a track one time, so the stop of a held track gives no report.
  for (const auto &member : group.members) {
    if (member.isHeld) {
      releaseTrack(member.key.handle.generation);
    }
  }
  return {.end = groupEnd(tag, group, false), .commandsToStop = std::move(commandsToStop)};
}

NativeLayoutGroupCancel NativeLayoutGroups::removeForFrameDriver(const GroupMap::iterator groupIt) {
  const auto &group = groupIt->second;
  if (group.hasCallbackResult) {
    return remove(groupIt);
  }
  FrameDriverHandover handover{
      .tag = groupIt->first,
      .type = group.type,
      .config = group.config,
      .joinedTracks = {},
      .originOffset = group.originOffset};
  for (const auto &member : group.members) {
    if (member.key.handle.generation != group.buildId) {
      handover.joinedTracks.push_back(member.key);
    }
  }
  for (const auto &member : group.endedMembers) {
    handover.endedTracks.push_back(member.track);
  }
  auto removed = remove(groupIt);
  removed.end.frameDriverHandover = std::move(handover);
  return removed;
}

NativeLayoutBuildEnd NativeLayoutGroups::stop(NativeLayoutGroupCancel removed) const {
  for (const auto &handle : removed.commandsToStop) {
    host_->cancel(handle, TrackStopMode::SettleToModel);
  }
  return std::move(removed.end);
}

bool NativeLayoutGroups::releaseTrack(const uint64_t buildId) {
  const auto countIt = liveTrackCounts_.find(buildId);
  if (countIt == liveTrackCounts_.end() || --countIt->second > 0) {
    return false;
  }
  liveTrackCounts_.erase(countIt);
  return true;
}

} // namespace reanimated
