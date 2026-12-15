#include <reanimated/Fabric/updates/SynchronousWritesTracker.h>

#include <algorithm>

namespace reanimated {

void SynchronousWritesTracker::onWillCommit(
    const RootShadowNode::Shared &rootShadowNode,
    const PropsMap *registryProps) {
  auto lock = std::scoped_lock{mutex_};
  const auto threadId = std::this_thread::get_id();
  pendingCommits_.erase(threadId);
  if (rootShadowNode->getChildren().empty()) {
    return;
  }
  const auto surfaceId = rootShadowNode->getSurfaceId();
  auto &surface = surfaces_[surfaceId];
  if (registryProps) {
    surface.epoch++;
  }
  auto &pending = pendingCommits_.try_emplace(threadId, surfaceId, surface.epoch, std::nullopt).first->second;
  if (registryProps && !surface.uncommitted.empty()) {
    pending.snapshot = surface.uncommitted.captureSnapshot(*registryProps, revision_);
  }
}

void SynchronousWritesTracker::onDidCommit(const RootShadowNode::Shared &rootShadowNode) {
  auto lock = std::scoped_lock{mutex_};
  const auto pendingCommit = pendingCommits_.extract(std::this_thread::get_id());
  if (pendingCommit.empty() || pendingCommit.mapped().surfaceId != rootShadowNode->getSurfaceId()) {
    return;
  }
  const auto surfaceIt = surfaces_.find(pendingCommit.mapped().surfaceId);
  if (surfaceIt == surfaces_.end()) {
    return;
  }
  rememberRoot(surfaceIt->second, rootShadowNode, pendingCommit.mapped().epoch);
  if (const auto &snapshot = pendingCommit.mapped().snapshot) {
    surfaceIt->second.uncommitted.onReactCommit(*snapshot);
  }
}

void SynchronousWritesTracker::rememberRoot(
    SurfaceState &surface,
    const RootShadowNode::Shared &rootShadowNode,
    const Epoch epoch) {
  auto &committedRoots = surface.committedRoots;
  while (!committedRoots.empty() && committedRoots.front().rootShadowNode.expired()) {
    committedRoots.pop_front();
  }
  committedRoots.push_back({rootShadowNode, epoch});
}

void SynchronousWritesTracker::onSynchronousWrite(const UpdatesBatch &synchronousUpdatesBatch) {
  auto lock = std::scoped_lock{mutex_};
  ++revision_;
  for (const auto &[shadowNodeFamily, props] : synchronousUpdatesBatch) {
    auto &surface = surfaces_[shadowNodeFamily->getSurfaceId()];
    surface.uncommitted.record(shadowNodeFamily, props, frame_, revision_);
    if (surface.epoch != surface.mountedEpoch) {
      surface.writes.insert_or_assign(shadowNodeFamily->getTag(), Write{shadowNodeFamily, surface.epoch});
    }
  }
}

void SynchronousWritesTracker::onFrameStart() {
  auto lock = std::scoped_lock{mutex_};
  ++frame_;
}

bool SynchronousWritesTracker::hasUncommittedWrites() const {
  auto lock = std::scoped_lock{mutex_};
  return std::any_of(
      surfaces_.begin(), surfaces_.end(), [](const auto &entry) { return !entry.second.uncommitted.empty(); });
}

void SynchronousWritesTracker::requestTouchCommit(const SurfaceId surfaceId) {
  auto lock = std::scoped_lock{mutex_};
  if (auto it = surfaces_.find(surfaceId); it != surfaces_.end()) {
    it->second.uncommitted.requestTouchCommit();
  }
}

uint64_t SynchronousWritesTracker::collectWrites(
    std::unordered_map<SurfaceId, PropsMap> &updates,
    const std::optional<SurfaceId> onlySurface) const {
  auto lock = std::scoped_lock{mutex_};
  if (onlySurface) {
    if (auto it = surfaces_.find(*onlySurface); it != surfaces_.end()) {
      it->second.uncommitted.collectWrites(*onlySurface, frame_, updates);
    }
    return revision_;
  }
  for (const auto &[surfaceId, surface] : surfaces_) {
    surface.uncommitted.collectWrites(surfaceId, frame_, updates);
  }
  return revision_;
}

void SynchronousWritesTracker::onReanimatedCommit(
    const SurfaceId surfaceId,
    const PropsMap &committed,
    const uint64_t revision) {
  auto lock = std::scoped_lock{mutex_};
  if (auto it = surfaces_.find(surfaceId); it != surfaces_.end()) {
    it->second.uncommitted.onReanimatedCommit(committed, revision);
  }
}

void SynchronousWritesTracker::onMountReport(const RootShadowNode::Shared &mountedRootShadowNode) {
  auto lock = std::scoped_lock{mutex_};
  const auto surfaceIt = surfaces_.find(mountedRootShadowNode->getSurfaceId());
  if (surfaceIt == surfaces_.end()) {
    return;
  }
  auto &surface = surfaceIt->second;
  auto &committedRoots = surface.committedRoots;
  const auto it = std::find_if(committedRoots.begin(), committedRoots.end(), [&](const CommittedRoot &root) {
    return root.rootShadowNode.lock() == mountedRootShadowNode;
  });
  if (it == committedRoots.end()) {
    return;
  }
  surface.reportedEpoch = it->epoch;
  committedRoots.erase(committedRoots.begin(), it + 1);
}

void SynchronousWritesTracker::onSurfaceStop(const SurfaceId surfaceId) {
  auto lock = std::scoped_lock{mutex_};
  surfaces_.erase(surfaceId);
}

std::vector<ShadowNodeFamily::Shared> SynchronousWritesTracker::getFamiliesToRewrite() const {
  auto lock = std::scoped_lock{mutex_};
  std::vector<ShadowNodeFamily::Shared> families;
  for (const auto &[_, surface] : surfaces_) {
    for (const auto &[tag, write] : surface.writes) {
      families.push_back(write.shadowNodeFamily);
    }
  }
  return families;
}

void SynchronousWritesTracker::onRewrite() {
  auto lock = std::scoped_lock{mutex_};
  for (auto &[_, surface] : surfaces_) {
    const auto mountedEpoch = surface.reportedEpoch;
    surface.mountedEpoch = mountedEpoch;
    std::erase_if(surface.writes, [mountedEpoch](const auto &entry) { return entry.second.epoch <= mountedEpoch; });
  }
}

} // namespace reanimated
