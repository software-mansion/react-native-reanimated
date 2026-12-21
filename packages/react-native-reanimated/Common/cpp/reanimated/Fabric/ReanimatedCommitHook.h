#pragma once

#include <reanimated/Compat/ReactNativeVersionCompat.h>
#include <reanimated/Fabric/MountedRootsRegistry.h>
#include <reanimated/Fabric/updates/SynchronousWritesTracker.h>
#include <reanimated/Fabric/updates/UpdatesRegistryManager.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsProxyRegistry.h>
#include <reanimated/TextTransitions/AnimatedTextOverlays.h>

#include <react/renderer/uimanager/UIManagerCommitHook.h>

#include <memory>
#include <vector>

using namespace facebook::react;

namespace reanimated {

class ReanimatedCommitHook : public UIManagerCommitHook {
 public:
  ReanimatedCommitHook(
      const std::shared_ptr<UIManager> &uiManager,
      const std::shared_ptr<UpdatesRegistryManager> &updatesRegistryManager,
      const std::shared_ptr<MountedRootsRegistry> &mountedRootsRegistry,
      const std::shared_ptr<LayoutAnimationsProxyRegistry> &layoutAnimationsProxyRegistry,
      const std::shared_ptr<LayoutAnimationsManager> &layoutAnimationsManager,
      const std::shared_ptr<SynchronousWritesTracker> &synchronousWritesTracker);

  ~ReanimatedCommitHook() noexcept override;

  void commitHookWasRegistered(UIManager const &) noexcept override {}

  void commitHookWasUnregistered(UIManager const &) noexcept override {}

  std::shared_ptr<LayoutAnimationsProxy> registerLayoutAnimations(const ShadowTree &shadowTree);

  RootShadowNode::Unshared shadowTreeWillCommit(
      ShadowTree const &shadowTree,
      RootShadowNode::Shared const &oldRootShadowNode,
      RootShadowNode::Unshared const &newRootShadowNode,
      const ShadowTreeCommitOptions &commitOptions) noexcept override;

#if REACT_NATIVE_VERSION_MINOR >= 88
  void shadowTreeDidCommit(
      const ShadowTree &shadowTree,
      const RootShadowNode::Shared &rootShadowNode,
      const std::vector<const LayoutableShadowNode *> &affectedLayoutableNodes) noexcept override;
#endif

 private:
  void trackCommit(const RootShadowNode::Shared &rootShadowNode, bool carriesRegistryValues) const;
  void trackWillCommit(const RootShadowNode::Shared &rootShadowNode, bool carriesRegistryValues) const;
  void trackDidCommit(const RootShadowNode::Shared &rootShadowNode) const;

  std::shared_ptr<UIManager> uiManager_;
  std::shared_ptr<UpdatesRegistryManager> updatesRegistryManager_;
  std::shared_ptr<AnimatedTextOverlays> animatedTextOverlays_;
  std::shared_ptr<MountedRootsRegistry> mountedRootsRegistry_;
  std::shared_ptr<LayoutAnimationsProxyRegistry> layoutAnimationsProxyRegistry_;
  std::shared_ptr<LayoutAnimationsManager> layoutAnimationsManager_;
  std::shared_ptr<SynchronousWritesTracker> synchronousWritesTracker_;
};

} // namespace reanimated
