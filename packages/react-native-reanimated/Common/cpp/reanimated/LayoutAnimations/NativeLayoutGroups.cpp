#include <reanimated/LayoutAnimations/NativeLayoutGroups.h>

#include <algorithm>
#include <iterator>
#include <utility>

namespace reanimated {

using namespace native_animation;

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
    std::shared_ptr<worklets::Serializable> config) {
  const std::lock_guard<std::mutex> lock(mutex_);
  Group group{
      .buildId = request.handle.generation, .config = std::move(config), .members = {}, .replacedAtAdmission = {}};
  std::optional<NativeLayoutBuildEnd> oldGroupEnd;

  if (const auto oldGroupIt = groups_.find(request.handle.tag); oldGroupIt != groups_.end()) {
    auto &oldGroup = oldGroupIt->second;
    oldGroupEnd = groupEnd(oldGroup.buildId, false);
    group.replacedAtAdmission = std::move(oldGroup.replacedAtAdmission);
    for (const auto &member : oldGroup.members) {
      if (replacesTarget(request.tracks, member.key)) {
        group.replacedAtAdmission.push_back(member.key);
      } else {
        group.members.push_back(member);
      }
    }
    for (const auto &member : oldGroup.endedMembers) {
      (replacesTarget(request.tracks, member) ? removedEndedMembers_ : group.endedMembers).push_back(member);
    }
  }

  for (const auto &track : request.tracks) {
    group.members.push_back({{request.handle, track.target}, track});
  }
  liveTrackCounts_.insert_or_assign(group.buildId, request.tracks.size());
  groups_.insert_or_assign(request.handle.tag, std::move(group));
  return oldGroupEnd;
}

std::vector<TrackKey> NativeLayoutGroups::members(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? std::vector<TrackKey>{} : keysOf(groupIt->second.members);
}

std::vector<TrackKey> NativeLayoutGroups::endedMembers(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? std::vector<TrackKey>{} : groupIt->second.endedMembers;
}

bool NativeLayoutGroups::canContinueOn(
    const facebook::react::ShadowView &view,
    const std::vector<AnimationTrack> &replacements) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(view.tag);
  return groupIt == groups_.end() || std::ranges::all_of(groupIt->second.members, [&](const Member &member) {
           return replacesTarget(replacements, member.key) || host_->canRealize(member.track, view);
         });
}

std::shared_ptr<worklets::Serializable> NativeLayoutGroups::config(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? nullptr : groupIt->second.config;
}

bool NativeLayoutGroups::hasGroups() {
  const std::lock_guard<std::mutex> lock(mutex_);
  return !groups_.empty();
}

std::optional<NativeLayoutBuildEnd> NativeLayoutGroups::cancel(const Tag tag) {
  const std::lock_guard<std::mutex> lock(mutex_);
  const auto groupIt = groups_.find(tag);
  return groupIt == groups_.end() ? std::nullopt : std::optional(fail(groupIt));
}

NativeLayoutBuildEnds NativeLayoutGroups::clear() {
  const std::lock_guard<std::mutex> lock(mutex_);
  NativeLayoutBuildEnds ends;
  for (const auto &[tag, group] : groups_) {
    liveTrackCounts_.erase(group.buildId);
    ends.push_back(groupEnd(group.buildId, false));
  }
  groups_.clear();
  for (const auto &[buildId, liveTrackCount] : liveTrackCounts_) {
    ends.push_back({buildId, std::nullopt, true});
  }
  liveTrackCounts_.clear();
  removedEndedMembers_.clear();
  return ends;
}

void NativeLayoutGroups::onAnimationAdmitted(const AnimationHandle &handle) {
#ifndef NDEBUG
  host_->trace().record({.event = TraceEventType::ClientAdmitted, .handle = handle});
#endif
  const std::lock_guard<std::mutex> lock(mutex_);
  if (const auto groupIt = groups_.find(handle.tag);
      groupIt != groups_.end() && groupIt->second.buildId == handle.generation) {
    groupIt->second.replacedAtAdmission.clear();
  }
}

void NativeLayoutGroups::onTrackEnded(const TrackKey &track, const bool finished) {
  NativeLayoutBuildEnds ends;
  {
    const std::lock_guard<std::mutex> lock(mutex_);
    const auto buildId = track.handle.generation;
    const auto groupIt = groups_.find(track.handle.tag);
    const bool isMember = groupIt != groups_.end() &&
        std::ranges::find(groupIt->second.members, track, &Member::key) != groupIt->second.members.end();
    const bool becomesEndedMember = finished && isMember && groupIt->second.members.size() > 1;
    if (!becomesEndedMember && releaseTrack(buildId) && !waitsForCallback(track.handle)) {
      ends.push_back({buildId, std::nullopt, true});
    }
    if (isMember && !finished) {
      ends.push_back(fail(groupIt));
    } else if (becomesEndedMember) {
      std::erase_if(groupIt->second.members, [&track](const Member &member) { return member.key == track; });
      groupIt->second.endedMembers.push_back(track);
    } else if (isMember) {
      releaseEndedMembers(groupIt->second.endedMembers, ends);
      ends.push_back(groupEnd(groupIt->second.buildId, true));
      groups_.erase(groupIt);
    }
    releaseEndedMembers(std::exchange(removedEndedMembers_, {}), ends);
  }
  if (!ends.empty()) {
    onBuildsEnded_(std::move(ends));
  }
}

void NativeLayoutGroups::onAnimationEnded(const AnimationHandle &handle, const AnimationResult result) {
#ifndef NDEBUG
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
      ends.push_back({handle.generation, std::nullopt, true});
    }
    if (groupIt != groups_.end() && needsCommand(groupIt->second)) {
      ends.push_back(fail(groupIt));
    }
    releaseEndedMembers(std::exchange(removedEndedMembers_, {}), ends);
  }
  if (!ends.empty()) {
    onBuildsEnded_(std::move(ends));
  }
}

bool NativeLayoutGroups::releaseTrack(const uint64_t buildId) {
  const auto countIt = liveTrackCounts_.find(buildId);
  if (countIt == liveTrackCounts_.end() || --countIt->second > 0) {
    return false;
  }
  liveTrackCounts_.erase(countIt);
  return true;
}

bool NativeLayoutGroups::waitsForCallback(const AnimationHandle &handle) const {
  const auto groupIt = groups_.find(handle.tag);
  return groupIt != groups_.end() && groupIt->second.buildId == handle.generation;
}

void NativeLayoutGroups::releaseEndedMembers(const std::vector<TrackKey> &endedMembers, NativeLayoutBuildEnds &ends) {
  for (const auto &member : endedMembers) {
    if (releaseTrack(member.handle.generation) && !waitsForCallback(member.handle)) {
      ends.push_back({member.handle.generation, std::nullopt, true});
    }
  }
}

std::vector<TrackKey> NativeLayoutGroups::keysOf(const std::vector<Member> &members) {
  std::vector<TrackKey> keys;
  keys.reserve(members.size());
  for (const auto &member : members) {
    keys.push_back(member.key);
  }
  return keys;
}

NativeLayoutBuildEnd NativeLayoutGroups::groupEnd(const uint64_t buildId, const bool callbackResult) const {
  return {buildId, callbackResult, !liveTrackCounts_.contains(buildId)};
}

NativeLayoutBuildEnd NativeLayoutGroups::fail(const GroupMap::iterator groupIt) {
  const auto group = std::move(groupIt->second);
  groups_.erase(groupIt);
  std::ranges::copy(group.endedMembers, std::back_inserter(removedEndedMembers_));

  std::vector<AnimationHandle> handles;
  appendHandles(handles, keysOf(group.members));
  appendHandles(handles, group.replacedAtAdmission);
  for (const auto &handle : handles) {
    host_->cancel(handle, TrackStopMode::SettleToModel);
  }
  return groupEnd(group.buildId, false);
}

} // namespace reanimated
