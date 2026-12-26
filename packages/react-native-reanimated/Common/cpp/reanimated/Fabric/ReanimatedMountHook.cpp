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
    const std::shared_ptr<native_animation::NativeAnimationHost> &nativeAnimationHost,
    const std::function<void()> &requestFlush)
    : uiManager_(uiManager),
      updatesRegistryManager_(updatesRegistryManager),
      mountedRootsRegistry_(mountedRootsRegistry),
      layoutAnimationsProxyRegistry_(layoutAnimationsProxyRegistry),
      layoutAnimationsManager_(layoutAnimationsManager),
      synchronousWritesTracker_(synchronousWritesTracker),
      nativeAnimationHost_(nativeAnimationHost),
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
    std::vector<RemovedView> removedViews;
    {
      auto lock = updatesRegistryManager_->lock();
      mountedRootsRegistry_->set(rootShadowNode);
      removedViews = updatesRegistryManager_->handleNodeRemovals(rootShadowNode->getSurfaceId());
    }
    releaseLayoutAnimationConfigs(removedViews);
    return;
  }

  if (synchronousWritesTracker_) {
    synchronousWritesTracker_->onMountReport(rootShadowNode);
  }

  auto reaShadowNode = std::reinterpret_pointer_cast<const ReanimatedCommitShadowNode>(rootShadowNode);

  const bool isReanimatedMount = reaShadowNode->hasReanimatedMountTrait();
  std::vector<RemovedView> removedViews;

  {
    auto lock = updatesRegistryManager_->lock();
    mountedRootsRegistry_->set(rootShadowNode);

    // Always drain removable nodes, even on Reanimated's own commits. While CSS
    // animations run every mount carries the mount trait, so returning early here
    // would skip removals for the whole animation and leak unmounted nodes if the
    // tree is torn down mid-animation.
    removedViews = updatesRegistryManager_->handleNodeRemovals(rootShadowNode->getSurfaceId());

    if (!isReanimatedMount) {
      // When a commit from React Native has finished, we reset the skip commit
      // flag in order to allow Reanimated to commit its tree.
      updatesRegistryManager_->unpauseReanimatedCommits();
      if (updatesRegistryManager_->shouldCommitAfterPause()) {
        requestFlush_();
      }
    }
  }

  releaseLayoutAnimationConfigs(removedViews);
}

// Only after the mount: the pull that deletes a view still reads its configs.
void ReanimatedMountHook::releaseLayoutAnimationConfigs(const std::vector<RemovedView> &removedViews) const {
  if (layoutAnimationsProxyRegistry_) {
    layoutAnimationsProxyRegistry_->releaseLayoutAnimationConfigs(removedViews, *layoutAnimationsManager_);
  }
}

void ReanimatedMountHook::shadowTreeDidUnmount(SurfaceId surfaceId, HighResTimeStamp /*unmountTime*/) noexcept {
  if (layoutAnimationsProxyRegistry_) {
    layoutAnimationsProxyRegistry_->remove(surfaceId);
  }
  if (synchronousWritesTracker_) {
    synchronousWritesTracker_->onSurfaceStop(surfaceId);
  }
  if (nativeAnimationHost_) {
    nativeAnimationHost_->closeSurface(surfaceId);
  }

  auto lock = updatesRegistryManager_->lock();
  mountedRootsRegistry_->remove(surfaceId);
}

} // namespace reanimated
