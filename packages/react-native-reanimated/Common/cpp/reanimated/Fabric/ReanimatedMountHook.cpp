#include <reanimated/Compat/ReactNativeVersionCompat.h>
#include <reanimated/Fabric/ReanimatedCommitShadowNode.h>
#include <reanimated/Fabric/ReanimatedMountHook.h>
#include <reanimated/Tools/FeatureFlags.h>
#include <reanimated/Tools/ReanimatedSystraceSection.h>

#include <memory>
#include <vector>

namespace reanimated {

ReanimatedMountHook::ReanimatedMountHook(
    const std::shared_ptr<UIManager> &uiManager,
    const std::shared_ptr<UpdatesRegistryManager> &updatesRegistryManager,
    const std::shared_ptr<MountedRootsRegistry> &mountedRootsRegistry,
    const std::shared_ptr<LayoutAnimationsProxyRegistry> &layoutAnimationsProxyRegistry,
    const std::shared_ptr<LayoutAnimationsManager> &layoutAnimationsManager,
    const std::shared_ptr<SynchronousWritesTracker> &synchronousWritesTracker,
    const std::function<void()> &requestFlush)
    : uiManager_(uiManager),
      updatesRegistryManager_(updatesRegistryManager),
      mountedRootsRegistry_(mountedRootsRegistry),
      layoutAnimationsProxyRegistry_(layoutAnimationsProxyRegistry),
      layoutAnimationsManager_(layoutAnimationsManager),
      synchronousWritesTracker_(synchronousWritesTracker),
      requestFlush_(requestFlush) {
  uiManager_->registerMountHook(*this);
}

ReanimatedMountHook::~ReanimatedMountHook() noexcept {
  uiManager_->unregisterMountHook(*this);
}

void ReanimatedMountHook::shadowTreeDidMount(
    const RootShadowNode::Shared &rootShadowNode,
    HighResTimeStamp mountTime) noexcept {
  ReanimatedSystraceSection s("ReanimatedMountHook::shadowTreeDidMount");

  if constexpr (StaticFeatureFlags::getFlag("USE_ANIMATION_BACKEND")) {
    std::vector<Tag> removedTags;
    {
      auto lock = updatesRegistryManager_->lock();
      mountedRootsRegistry_->set(rootShadowNode);
      removedTags = updatesRegistryManager_->handleNodeRemovals(rootShadowNode->getSurfaceId());
    }
    releaseSharedTransitionConfigs(removedTags);
    return;
  }

  if (synchronousWritesTracker_) {
    synchronousWritesTracker_->onMountReport(rootShadowNode);
  }

  std::vector<Tag> removedTags;

  {
    auto lock = updatesRegistryManager_->lock();
    mountedRootsRegistry_->set(rootShadowNode);

    // Always drain removable nodes, even on Reanimated's own commits. While CSS
    // animations run every mount carries the mount trait, so returning early here
    // would skip removals for the whole animation and leak unmounted nodes if the
    // tree is torn down mid-animation.
    removedTags = updatesRegistryManager_->handleNodeRemovals(rootShadowNode->getSurfaceId());

#if REACT_NATIVE_VERSION_MINOR < 88
    // Before 0.88 there is no `shadowTreeDidCommit`, so the pause lasts until the mount.
    const auto reaShadowNode = std::reinterpret_pointer_cast<const ReanimatedCommitShadowNode>(rootShadowNode);
    if (!reaShadowNode->hasReanimatedMountTrait()) {
      updatesRegistryManager_->unpauseReanimatedCommits();
    }
#endif
    // During a pause the flush would be skipped again, so the request waits for the mount of the pausing commit.
    if (!updatesRegistryManager_->shouldReanimatedSkipCommit() && updatesRegistryManager_->shouldCommitAfterPause()) {
      requestFlush_();
    }
  }

  releaseSharedTransitionConfigs(removedTags);
}

// Only after the mount: the pull that deletes a shared transition source still reads its config.
void ReanimatedMountHook::releaseSharedTransitionConfigs(const std::vector<Tag> &removedTags) const {
  if (layoutAnimationsProxyRegistry_) {
    layoutAnimationsProxyRegistry_->releaseSharedTransitionConfigs(removedTags, *layoutAnimationsManager_);
  }
}

void ReanimatedMountHook::shadowTreeDidUnmount(SurfaceId surfaceId, HighResTimeStamp /*unmountTime*/) noexcept {
  if (layoutAnimationsProxyRegistry_) {
    layoutAnimationsProxyRegistry_->remove(surfaceId);
  }
  if (synchronousWritesTracker_) {
    synchronousWritesTracker_->onSurfaceStop(surfaceId);
  }

  auto lock = updatesRegistryManager_->lock();
  mountedRootsRegistry_->remove(surfaceId);
}

} // namespace reanimated
