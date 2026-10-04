#pragma once

#include <react/renderer/mounting/ShadowTree.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsProxy.h>

#include <memory>
#include <mutex>
#include <unordered_map>
#include <vector>

namespace reanimated {

class LayoutAnimationsProxyRegistry {
 public:
  explicit LayoutAnimationsProxyRegistry(const LayoutAnimationsProxyDependencies &dependencies);

  std::shared_ptr<LayoutAnimationsProxy> registerSurface(const facebook::react::ShadowTree &shadowTree);
  void surfaceDidMount(SurfaceId surfaceId) const;
  void remove(SurfaceId surfaceId);
#ifndef NDEBUG
  void armNativeLayoutStart(Tag tag, const ArmedNativeLayoutStart &armedStart) const;
  void cancelNativeLayoutCommand(Tag tag) const;
#endif

  std::optional<SurfaceId> progressLayoutAnimation(int tag, const jsi::Object &newStyle);
  std::optional<SurfaceId> endLayoutAnimation(int tag, bool shouldRemove);
  std::optional<SurfaceId> onTransitionProgress(int tag, double progress, bool isClosing, bool isGoingForward);
  std::optional<SurfaceId> onGestureCancel(int tag);
  void onSharedTransitionConfigured(const std::vector<Tag> &viewTags) const;
  void releaseSharedTransitionConfigs(
      const std::vector<Tag> &removedTags,
      LayoutAnimationsManager &layoutAnimationsManager) const;
  void flushLayoutAnimationOperations() const;
  void applySynchronousProps(const UpdatesBatch &updatesBatch, bool trackInLightTree);
  void composeSynchronousProps(UpdatesBatch &updatesBatch) const;

 private:
  std::vector<std::shared_ptr<LayoutAnimationsProxy>> instances() const;

  const LayoutAnimationsProxyDependencies dependencies_;
  mutable std::mutex instancesMutex_;
  std::unordered_map<SurfaceId, std::shared_ptr<LayoutAnimationsProxy>> instances_;
};

} // namespace reanimated
