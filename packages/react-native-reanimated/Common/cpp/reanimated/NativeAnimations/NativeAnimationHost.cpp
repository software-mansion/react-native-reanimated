#include <reanimated/NativeAnimations/NativeAnimationHost.h>
#include <reanimated/Tools/ReanimatedSystraceSection.h>

#include <algorithm>
#include <utility>
#include <variant>

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
#define RECORD_TRACE(...) trace_.record(TraceEvent{__VA_ARGS__})
#else
#define RECORD_TRACE(...) ((void)0)
#endif

namespace reanimated::native_animation {

namespace {

bool isSameView(const AnimationHandle &lhs, const AnimationHandle &rhs) {
  return lhs.surfaceId == rhs.surfaceId && lhs.tag == rhs.tag;
}

bool hasPriorityOver(const AnimationOwner incoming, const AnimationOwner active) {
  return incoming == AnimationOwner::Layout || active != AnimationOwner::Layout;
}

bool overlapsAny(const AnimationTarget target, const std::vector<AnimationTrack> &tracks) {
  return std::ranges::any_of(
      tracks, [target](const AnimationTrack &track) { return targetsOverlap(track.target, target); });
}

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
std::optional<AnimationHandle> optionalOf(const AnimationHandle *handle) {
  return handle == nullptr ? std::nullopt : std::optional(*handle);
}
#endif

} // namespace

std::shared_ptr<NativeAnimationHost> NativeAnimationHost::create(std::shared_ptr<NativeAnimationPlatform> platform) {
  auto host = std::shared_ptr<NativeAnimationHost>(new NativeAnimationHost(std::move(platform)));
  host->platform_->setTrackEndListener(
      [weakHost = host->weak_from_this()](
          const TrackKey &key, const bool finished, const std::optional<double> animationTimeMs) {
        if (const auto strongHost = weakHost.lock()) {
          strongHost->enqueue([weakHost, key, finished, animationTimeMs] {
            if (const auto strongHost = weakHost.lock()) {
              strongHost->onPlatformTrackEnded(key, finished, animationTimeMs);
            }
          });
        }
      });
  return host;
}

NativeAnimationHost::NativeAnimationHost(std::shared_ptr<NativeAnimationPlatform> platform)
    : platform_(std::move(platform)) {}

void NativeAnimationHost::start(AnimationRequest request, std::weak_ptr<NativeAnimationClient> client) {
  enqueue([weakThis = weak_from_this(), request = std::move(request), client = std::move(client)] {
    if (const auto strongThis = weakThis.lock()) {
      strongThis->runStart(request, client);
    }
  });
}

void NativeAnimationHost::viewsDidMount() {
  ReanimatedSystraceSection section("NativeAnimationHost::viewsDidMount");
  platform_->viewsDidMount();
}

void NativeAnimationHost::runAfterMount(const std::vector<MountedOperation> &operations) {
  ReanimatedSystraceSection section("NativeAnimationHost::runAfterMount");
  Deliveries deliveries;
  for (const auto &operation : operations) {
    std::visit([this, &deliveries](const auto &mounted) { runMounted(mounted, deliveries); }, operation);
  }
  if (deliveries.empty()) {
    return;
  }
  post(mountReports_, [deliveries = std::move(deliveries)] {
    for (const auto &delivery : deliveries) {
      delivery();
    }
  });
}

void NativeAnimationHost::runInNextPass(std::function<void()> operation) {
  enqueue(std::move(operation));
}

void NativeAnimationHost::runMounted(const MountedStart &start, Deliveries &deliveries) {
  RECORD_TRACE(
          .event = TraceEventType::Received,
          .handle = start.request.handle,
          .originTimestampMs = start.request.originTimestampMs);
  admit(start.request, start.client, deliveries);
}

void NativeAnimationHost::runMounted(const MountedStop &stop, Deliveries &deliveries) {
  const auto commandIt = commands_.find(stop.handle);
  if (commandIt != commands_.end()) {
    stopCommand(commandIt, TrackStopMode::SettleToModel, AnimationOutcome::Cancelled, deliveries);
  } else {
    RECORD_TRACE(.event = TraceEventType::MountedStopIgnored, .handle = stop.handle);
  }
}

void NativeAnimationHost::runMounted(const MountedModel &model, Deliveries & /*deliveries*/) {
  for (const auto &[handle, command] : commands_) {
    if (handle.surfaceId != model.surfaceId || handle.tag != model.tag) {
      continue;
    }
    for (const auto &track : command.tracks) {
      if (track.target == model.target) {
        platform_->modelDidChange({handle, track.target}, model.value);
      }
    }
  }
}

void NativeAnimationHost::cancel(const AnimationHandle &handle, const TrackStopMode mode) {
  enqueue([weakThis = weak_from_this(), handle, mode] {
    if (const auto strongThis = weakThis.lock()) {
      strongThis->runCancel(handle, mode);
    }
  });
}

void NativeAnimationHost::closeSurface(const SurfaceId surfaceId) {
  enqueue([weakThis = weak_from_this(), surfaceId] {
    if (const auto strongThis = weakThis.lock()) {
      strongThis->runCloseSurface(surfaceId);
    }
  });
}

bool NativeAnimationHost::isFinalStateMounted(const AnimationRequest &request) const {
  const auto resolution = platform_->resolve(request);
  const auto *refusal = std::get_if<AnimationResultReason>(&resolution);
  return !refusal ||
      (*refusal != AnimationResultReason::TargetUnavailable && *refusal != AnimationResultReason::EndpointMismatch);
}

std::optional<UnsupportedTargetCause> NativeAnimationHost::unsupportedTargetCause(
    const AnimationTrack &track,
    const facebook::react::ShadowView &view) const {
  return platform_->unsupportedTargetCause(track, view);
}

bool NativeAnimationHost::movesOnlyPlanarTransforms() const {
  return platform_->movesOnlyPlanarTransforms();
}

bool NativeAnimationHost::endsAtMountedTransform(
    const facebook::react::Transform &end,
    const facebook::react::Transform &mounted) const {
  return platform_->endsAtMountedTransform(end, mounted);
}

double NativeAnimationHost::replacementLeadRefreshMs() const {
  return platform_->replacementLeadRefreshMs();
}

bool NativeAnimationHost::playsSizeChange(
    const facebook::react::ShadowView &before,
    const facebook::react::ShadowView &after) const {
  return platform_->playsSizeChange(before, after);
}

bool NativeAnimationHost::isMountedInWindow(const SurfaceId surfaceId, const Tag tag) const {
  return platform_->isInWindow(surfaceId, tag);
}

std::optional<PullMount> NativeAnimationHost::mountOfPull(const SurfaceId surfaceId) const {
  return platform_->mountOfPull(surfaceId);
}

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
void NativeAnimationHost::takeTrace(std::function<void(std::vector<TraceEvent>)> receiver) {
  enqueue([weakThis = weak_from_this(), receiver = std::move(receiver)] {
    if (const auto strongThis = weakThis.lock()) {
      receiver(strongThis->trace_.take());
    }
  });
}

TraceRecorder &NativeAnimationHost::trace() {
  return trace_;
}

void NativeAnimationHost::sampleTarget(
    const Tag tag,
    const AnimationTarget target,
    std::function<void(std::optional<TargetSample>)> receiver) {
  enqueue([weakThis = weak_from_this(), tag, target, receiver = std::move(receiver)] {
    if (const auto strongThis = weakThis.lock()) {
      auto sample = strongThis->platform_->sample(tag, target);
      if (sample) {
        sample->monotonicTimeMs = TraceRecorder::now();
      }
      receiver(std::move(sample));
    }
  });
}

void NativeAnimationHost::containerSizes(std::function<void(ContainerSizes)> receiver) {
  enqueue([weakThis = weak_from_this(), receiver = std::move(receiver)] {
    if (const auto strongThis = weakThis.lock()) {
      receiver(strongThis->ownContainerSizes());
    }
  });
}

ContainerSizes NativeAnimationHost::ownContainerSizes() {
  std::size_t tracks = 0;
  for (const auto &[_, command] : commands_) {
    tracks += command.tracks.size();
  }
  ContainerSizes sizes{{"commands", commands_.size()}, {"tracks", tracks}};
  {
    const std::lock_guard lock(queueMutex_);
    sizes.emplace("queue", queue_.size());
    sizes.emplace("mountReports", mountReports_.size());
  }
  addContainerSizes(sizes, "platform", platform_->containerSizes());
  return sizes;
}
#endif

void NativeAnimationHost::enqueue(Operation operation) {
  post(queue_, std::move(operation));
}

void NativeAnimationHost::post(std::deque<Operation> &queue, Operation operation) {
  ReanimatedSystraceSection section("NativeAnimationHost::post");
  {
    const std::lock_guard lock(queueMutex_);
    const bool hasPendingDrain = !queue_.empty() || !mountReports_.empty();
    queue.push_back(std::move(operation));
    if (hasPendingDrain) {
      return;
    }
  }
  platform_->postToUIThread([weakThis = weak_from_this()] {
    if (const auto strongThis = weakThis.lock()) {
      strongThis->drain();
    }
  });
}

void NativeAnimationHost::drain() {
  ReanimatedSystraceSection section("NativeAnimationHost::drain");
  while (true) {
    Operation operation;
    {
      const std::lock_guard lock(queueMutex_);
      auto &queue = mountReports_.empty() ? queue_ : mountReports_;
      if (queue.empty()) {
        break;
      }
      operation = std::move(queue.front());
      queue.pop_front();
    }
    operation();
  }
}

void NativeAnimationHost::runStart(
    const AnimationRequest &request,
    const std::weak_ptr<NativeAnimationClient> &client) {
  ReanimatedSystraceSection section("NativeAnimationHost::start");
  const auto &handle = request.handle;
  RECORD_TRACE(.event = TraceEventType::Received, .handle = handle, .originTimestampMs = request.originTimestampMs);

  Deliveries deliveries;
  if (platform_->isSurfaceRunning(handle.surfaceId)) {
    admit(request, client, deliveries);
  } else {
    endWithoutAdmission(handle, client, {AnimationOutcome::SurfaceDestroyed}, deliveries);
  }
  for (const auto &delivery : deliveries) {
    delivery();
  }
}

void NativeAnimationHost::admit(
    const AnimationRequest &request,
    const std::weak_ptr<NativeAnimationClient> &client,
    Deliveries &deliveries) {
  ReanimatedSystraceSection section("NativeAnimationHost::admit");
  const auto &handle = request.handle;
  if (commands_.contains(handle)) {
    endWithoutAdmission(handle, client, {AnimationOutcome::Rejected, AnimationResultReason::StaleIdentity}, deliveries);
    return;
  }
  if (const auto reason = validate(request)) {
    endWithoutAdmission(handle, client, {AnimationOutcome::Rejected, *reason}, deliveries);
    return;
  }

  auto resolution = platform_->resolve(request);
  if (const auto *reason = std::get_if<AnimationResultReason>(&resolution)) {
    endWithoutAdmission(handle, client, {AnimationOutcome::Rejected, *reason}, deliveries);
    return;
  }
  const auto &mountedAnimation = std::get<std::unique_ptr<MountedAnimation>>(resolution);

  const auto replacedTracks = conflictingTracks(request);
  const auto losesToActiveOwner = [&handle](const TrackKey &active) {
    return !hasPriorityOver(handle.owner, active.handle.owner);
  };
  if (const auto winner = std::ranges::find_if(replacedTracks, losesToActiveOwner); winner != replacedTracks.end()) {
    endWithoutAdmission(
        handle,
        client,
        {AnimationOutcome::Rejected, AnimationResultReason::OwnershipDenied},
        deliveries,
        &winner->handle);
    return;
  }

  std::vector<AnimationTarget> interruptedTargets;
  for (const auto &track : request.tracks) {
    const auto replaces = [&track](const TrackKey &replaced) {
      return targetsOverlap(track.target, replaced.target);
    };
    if (std::ranges::any_of(replacedTracks, replaces)) {
      interruptedTargets.push_back(track.target);
    }
  }
  if (const auto reason = mountedAnimation->prepare(interruptedTargets)) {
    endWithoutAdmission(handle, client, {AnimationOutcome::Rejected, *reason}, deliveries);
    return;
  }

  releaseReplacedTracks(replacedTracks, handle, deliveries);

  Command command{client, {}};
  command.tracks.reserve(request.tracks.size());
  for (const auto &track : request.tracks) {
    command.tracks.push_back({track.target, track.endpointPolicy});
    RECORD_TRACE(
            .event = TraceEventType::TrackStarted,
            .handle = handle,
            .target = track.target,
            .endpointPolicy = track.endpointPolicy,
            .passTimestampMs = mountedAnimation->passTimestampMs(),
            .durationMs = track.durationMs);
  }
  commands_.emplace(handle, std::move(command));
  mountedAnimation->start(replacedTracks);
  RECORD_TRACE(.event = TraceEventType::Admitted, .handle = handle);

  deliveries.emplace_back([client, handle] {
    if (const auto strongClient = client.lock()) {
      strongClient->onAnimationAdmitted(handle);
    }
  });
  for (const auto &track : request.tracks) {
    if (playbackOf(track) == TrackPlayback::Immediate) {
      endTrack({handle, track.target}, TrackEnd::Finished, deliveries);
    }
  }
}

void NativeAnimationHost::runCancel(const AnimationHandle &handle, const TrackStopMode mode) {
  const auto commandIt = commands_.find(handle);
  if (commandIt == commands_.end()) {
    return;
  }
  Deliveries deliveries;
  stopCommand(commandIt, mode, AnimationOutcome::Cancelled, deliveries);
  for (const auto &delivery : deliveries) {
    delivery();
  }
}

void NativeAnimationHost::runCloseSurface(const SurfaceId surfaceId) {
  RECORD_TRACE(.event = TraceEventType::SurfaceClosed, .handle = {.surfaceId = surfaceId});
  std::vector<AnimationHandle> handles;
  for (const auto &[handle, command] : commands_) {
    if (handle.surfaceId == surfaceId) {
      handles.push_back(handle);
    }
  }
  for (const auto &handle : handles) {
    Deliveries deliveries;
    stopCommand(commands_.find(handle), TrackStopMode::SettleToModel, AnimationOutcome::SurfaceDestroyed, deliveries);
    for (const auto &delivery : deliveries) {
      delivery();
    }
  }
}

void NativeAnimationHost::onPlatformTrackEnded(
    const TrackKey &key,
    const bool finished,
    const std::optional<double> animationTimeMs) {
  ReanimatedSystraceSection section("NativeAnimationHost::onPlatformTrackEnded");
  Deliveries deliveries;
  endTrack(key, finished ? TrackEnd::Finished : TrackEnd::PlatformRemoved, deliveries, animationTimeMs);
  for (const auto &delivery : deliveries) {
    delivery();
  }
}

void NativeAnimationHost::endTrack(
    const TrackKey &key,
    const TrackEnd end,
    Deliveries &deliveries,
    const std::optional<double> animationTimeMs) {
  const bool finished = end == TrackEnd::Finished;
  const auto found = findTrack(key);
  if (!found) {
    RECORD_TRACE(
            .event = TraceEventType::TrackEndIgnored, .handle = key.handle, .target = key.target, .finished = finished);
    return;
  }
  const auto [commandIt, trackIt] = *found;
  auto &command = commandIt->second;

  reportTrackEnd(command.client, *trackIt, key, end, deliveries, nullptr, animationTimeMs);
  const bool isHeld = finished && trackIt->endpointPolicy == EndpointPolicy::HoldWithoutCommit;
  if (isHeld) {
    return;
  }
  command.tracks.erase(trackIt);
  if (!command.tracks.empty()) {
    return;
  }
  if (!command.hasResult) {
    const auto result = finished
        ? AnimationResult{AnimationOutcome::Finished}
        : AnimationResult{AnimationOutcome::Interrupted, AnimationResultReason::PlatformRemoved};
    endCommand(key.handle, command, result, deliveries);
  }
  commands_.erase(commandIt);
}

std::optional<std::pair<NativeAnimationHost::CommandMap::iterator, std::vector<NativeAnimationHost::Track>::iterator>>
NativeAnimationHost::findTrack(const TrackKey &key) {
  const auto commandIt = commands_.find(key.handle);
  if (commandIt == commands_.end()) {
    return std::nullopt;
  }
  auto &tracks = commandIt->second.tracks;
  const auto trackIt = std::ranges::find(tracks, key.target, &Track::target);
  return trackIt == tracks.end() ? std::nullopt : std::optional(std::pair(commandIt, trackIt));
}

std::optional<AnimationResultReason> NativeAnimationHost::validate(const AnimationRequest &request) const {
  if (request.tracks.empty()) {
    return AnimationResultReason::InvalidPlan;
  }
  for (auto trackIt = request.tracks.begin(); trackIt != request.tracks.end(); ++trackIt) {
    const auto overlapsEarlier = [trackIt](const AnimationTrack &earlier) {
      return targetsOverlap(earlier.target, trackIt->target);
    };
    if (validateTrack(*trackIt) || std::any_of(request.tracks.begin(), trackIt, overlapsEarlier)) {
      return AnimationResultReason::InvalidPlan;
    }
  }
  return std::nullopt;
}

std::vector<TrackKey> NativeAnimationHost::conflictingTracks(const AnimationRequest &request) const {
  std::vector<TrackKey> conflicts;
  for (const auto &[handle, command] : commands_) {
    if (!isSameView(handle, request.handle)) {
      continue;
    }
    for (const auto &track : command.tracks) {
      if (overlapsAny(track.target, request.tracks)) {
        conflicts.push_back({handle, track.target});
      }
    }
  }
  return conflicts;
}

void NativeAnimationHost::endWithoutAdmission(
    const AnimationHandle &handle,
    const std::weak_ptr<NativeAnimationClient> &client,
    const AnimationResult result,
    Deliveries &deliveries,
    [[maybe_unused]] const AnimationHandle *conflictHandle) {
  RECORD_TRACE(
          .event = TraceEventType::Ended,
          .handle = handle,
          .result = result,
          .conflictHandle = optionalOf(conflictHandle));
  deliveries.emplace_back([client, handle, result] {
    if (const auto strongClient = client.lock()) {
      strongClient->onAnimationEnded(handle, result);
    }
  });
}

void NativeAnimationHost::releaseReplacedTracks(
    const std::vector<TrackKey> &replacedTracks,
    const AnimationHandle &replacement,
    Deliveries &deliveries) {
  for (const auto &key : replacedTracks) {
    const auto [commandIt, trackIt] = *findTrack(key);
    auto &command = commandIt->second;
    reportTrackEnd(command.client, *trackIt, key, TrackEnd::Stopped, deliveries, &replacement);
    command.tracks.erase(trackIt);
    if (!command.hasResult) {
      endCommand(key.handle, command, {AnimationOutcome::Interrupted}, deliveries, &replacement);
    }
    if (command.tracks.empty()) {
      commands_.erase(commandIt);
    }
  }
}

void NativeAnimationHost::stopCommand(
    const CommandMap::iterator commandIt,
    const TrackStopMode mode,
    const AnimationOutcome outcome,
    Deliveries &deliveries) {
  const auto handle = commandIt->first;
  auto command = std::move(commandIt->second);
  commands_.erase(commandIt);

  for (auto &track : command.tracks) {
    const TrackKey key{handle, track.target};
    platform_->stop(key, mode);
    reportTrackEnd(command.client, track, key, TrackEnd::Stopped, deliveries);
  }
  if (!command.hasResult) {
    endCommand(handle, command, {outcome}, deliveries);
  }
}

void NativeAnimationHost::endCommand(
    const AnimationHandle &handle,
    Command &command,
    const AnimationResult result,
    Deliveries &deliveries,
    [[maybe_unused]] const AnimationHandle *conflictHandle) {
  command.hasResult = true;
  RECORD_TRACE(
          .event = TraceEventType::Ended,
          .handle = handle,
          .result = result,
          .conflictHandle = optionalOf(conflictHandle));
  deliveries.emplace_back([client = command.client, handle, result] {
    if (const auto strongClient = client.lock()) {
      strongClient->onAnimationEnded(handle, result);
    }
  });
}

void NativeAnimationHost::reportTrackEnd(
    const std::weak_ptr<NativeAnimationClient> &client,
    Track &track,
    const TrackKey &key,
    const TrackEnd end,
    Deliveries &deliveries,
    [[maybe_unused]] const AnimationHandle *conflictHandle,
    [[maybe_unused]] const std::optional<double> animationTimeMs) {
  if (std::exchange(track.hasReportedEnd, true)) {
    return;
  }
  RECORD_TRACE(
          .event = TraceEventType::TrackEnded,
          .handle = key.handle,
          .target = key.target,
          .finished = end == TrackEnd::Finished,
          .animationTimeMs = animationTimeMs,
          .conflictHandle = optionalOf(conflictHandle));
  deliveries.emplace_back([client, key, end] {
    if (const auto strongClient = client.lock()) {
      strongClient->onTrackEnded(key, end);
    }
  });
}

} // namespace reanimated::native_animation
