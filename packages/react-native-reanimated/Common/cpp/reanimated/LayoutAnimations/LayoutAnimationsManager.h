#pragma once

#include <react/renderer/mounting/ShadowView.h>
#include <reanimated/Compat/ReactNativeGraphics.h>
#include <reanimated/Compat/WorkletsApi.h>
#include <reanimated/Fabric/RemovedView.h>
#include <reanimated/LayoutAnimations/LayoutAnimationType.h>
#include <reanimated/LayoutAnimations/LiveLayoutLeaf.h>
#include <reanimated/LayoutAnimations/NativeLayoutLimits.h>
#include <reanimated/LayoutAnimations/NativeLayoutPlatformRules.h>
#include <reanimated/Tools/ContainerSizes.h>

#include <jsi/jsi.h>
#include <atomic>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace reanimated {

using namespace facebook;
using namespace facebook::react;
using namespace worklets;
using SharedTag = std::string;

// The intersection of the frames of the ancestors that clip their content, in root coordinates.
struct AncestorClip {
  react::Rect frame;
  Float borderRadius = 0;

  bool operator==(const AncestorClip &other) const = default;
};

// [0] is before and [1] is after (best to use BeforeOrAfter enum)
struct Transition {
  ShadowView snapshot[2];
  Tag parentTag[2] = {0, 0};
  std::optional<Transform> transform[2];
  Float ancestorOpacity[2] = {1, 1};
  AncestorClip clip[2];
};

struct SharedTransitionManager {
  std::mutex mutex_;
  std::unordered_map<Tag, std::string> tagToName_;
  std::unordered_map<std::string, std::unordered_set<Tag>> nameToTags_;
  std::unordered_map<Tag, std::string> nativeIDToName_;
  // True while a shared transition config exists: set a name before its config, erase it after.
  std::atomic<bool> hasNames_{false};

  bool hasNames() const {
    return hasNames_.load(std::memory_order_acquire);
  }

  void setName(const Tag tag, const std::string &name) {
    removeName(tag);
    tagToName_[tag] = name;
    nameToTags_[name].insert(tag);
    hasNames_.store(true, std::memory_order_release);
  }

  void eraseName(const Tag tag) {
    removeName(tag);
    hasNames_.store(!tagToName_.empty(), std::memory_order_release);
  }

  void removeName(const Tag tag) {
    const auto it = tagToName_.find(tag);
    if (it == tagToName_.end()) {
      return;
    }
    const auto tagsIt = nameToTags_.find(it->second);
    tagsIt->second.erase(tag);
    if (tagsIt->second.empty()) {
      nameToTags_.erase(tagsIt);
    }
    tagToName_.erase(it);
  }
};

// The fadeContent() options of a shared transition. The children fade out until fadeOutEnd of the move.
struct SharedTransitionContentFade {
  std::shared_ptr<Serializable> fadeIn;
  double fadeOutEnd = 1;
};

struct SharedTransitionConfig {
  std::shared_ptr<Serializable> animation;
  std::optional<SharedTransitionContentFade> contentFade;
  std::shared_ptr<Serializable> callback;
  // The animation aims at the current geometry of its target in each frame.
  bool followsTarget = false;
};

struct LayoutAnimationConfig {
  int tag;
  LayoutAnimationType type;
  std::shared_ptr<Serializable> config;
  std::string sharedTransitionTag;
  std::optional<SharedTransitionContentFade> sharedTransitionContentFade;
  std::shared_ptr<Serializable> sharedTransitionCallback;
  bool sharedTransitionFollowsTarget = false;
  bool frameDriven = false;
};

struct RegisteredLayoutAnimation {
  std::shared_ptr<Serializable> config;
  bool frameDriven = false;
};

// TODO: Refactor LayoutAnimationsManager around surface-owned configuration.
// It is shared by all surface proxies, but configs carry no surface-lifetime identity,
// so orphaned configs cannot be cleaned up safely.
class LayoutAnimationsManager {
 public:
  LayoutAnimationsManager() : sharedTransitionManager_(std::make_shared<SharedTransitionManager>()) {}
  void configureAnimationBatch(const std::vector<LayoutAnimationConfig> &layoutAnimationsBatch);
  std::unique_lock<std::recursive_mutex> lockAndFlushConfigUpdates();
  void setShouldAnimateExiting(const int tag, const bool value);
  bool shouldAnimateExiting(const int tag, const bool shouldAnimate);
  RegisteredLayoutAnimation getLayoutAnimationConfig(const int tag, const LayoutAnimationType type);
  bool hasLayoutAnimationConfigs(const LayoutAnimationType type);
  std::optional<SharedTransitionConfig> getSharedTransitionConfig(const int tag);
  RegisteredLayoutAnimation takeExitingAnimationConfigAndClearTag(int tag);
  bool startLayoutAnimation(
      jsi::Runtime &rt,
      const int tag,
      const LayoutAnimationType type,
      const jsi::Object &values,
      const std::shared_ptr<Serializable> &config);
  /// Gives the value that each live leaf of a view has at the start time of this batch.
  jsi::Object captureLiveLayoutLeaves(jsi::Runtime &rt, const LiveLayoutLeaves &liveLeaves);
  /// Calls the builder of `config` one time and keeps its result on the UI runtime under `buildId`. Gives the
  /// summary of the result, or undefined when the builder throws. `liveLeaves` are the live leaves of the view.
  jsi::Value buildLayoutAnimation(
      jsi::Runtime &rt,
      uint64_t buildId,
      const jsi::Object &values,
      const std::shared_ptr<Serializable> &config,
      const NativeLayoutLimits &limits,
      const NativeLayoutPlatformRules &platformRules,
      const LiveLayoutLeaves &liveLeaves);
  /// Starts the frame-driven animation of the build. It continues the `liveLeaves` of the view and leaves out the
  /// leaves of the build with `overwrittenKeys`.
  bool startBuiltLayoutAnimation(
      jsi::Runtime &rt,
      int tag,
      LayoutAnimationType type,
      uint64_t buildId,
      const LiveLayoutLeaves &liveLeaves,
      bool isNativeHandover,
      const std::vector<std::string> &overwrittenKeys);
  /// Gives the result to the callback of a build that plays natively.
  void finishBuiltLayoutAnimation(jsi::Runtime &rt, uint64_t buildId, bool finished);
  void releaseBuiltLayoutAnimation(jsi::Runtime &rt, uint64_t buildId);
  void clearLayoutAnimationConfig(const int tag);
  void clearSharedTransitionConfigs(const std::vector<Tag> &tags);
  void clearConfigs(const std::vector<RemovedView> &removedViews);
  void clearSharedTransitionContentFade(int tag);
  void cancelLayoutAnimation(jsi::Runtime &rt, const int tag) const;
  void transferConfigFromNativeID(const int nativeId, const int tag);
  std::shared_ptr<SharedTransitionManager> getSharedTransitionManager();
  static bool
  runGuardedOnUIRuntime(jsi::Runtime &rt, const char *name, const std::function<void(jsi::Runtime &)> &call);
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  /// The number of entries of each config map. It holds one lock at a time.
  ContainerSizes containerSizes();
#endif

 private:
  static bool callLayoutAnimationsManager(
      jsi::Runtime &rt,
      const char *methodName,
      const std::function<void(jsi::Runtime &, const jsi::Function &)> &call);
  std::unordered_map<int, RegisteredLayoutAnimation> &getConfigsForType(const LayoutAnimationType type);
  static jsi::Object toJSValue(jsi::Runtime &rt, const NativeLayoutLimits &limits);
  static jsi::Object toJSValue(jsi::Runtime &rt, const NativeLayoutPlatformRules &platformRules);
  static jsi::Array toJSValue(jsi::Runtime &rt, const LiveLayoutLeaves &liveLeaves);
  static jsi::Array toJSValue(jsi::Runtime &rt, const std::vector<std::string> &keys);

  std::shared_ptr<SharedTransitionManager> sharedTransitionManager_;
  std::unordered_map<int, RegisteredLayoutAnimation> enteringAnimationsForNativeID_;
  std::unordered_map<int, SharedTransitionConfig> sharedTransitionsForNativeID_;
  std::unordered_map<int, SharedTransitionConfig> sharedTransitions_;
  std::unordered_map<int, RegisteredLayoutAnimation> progressSharedTransitions_;
  std::unordered_map<int, std::shared_ptr<Serializable>> progressSharedTransitionsForNativeID_;
  std::unordered_map<int, RegisteredLayoutAnimation> enteringAnimations_;
  std::unordered_map<int, RegisteredLayoutAnimation> exitingAnimations_;
  std::unordered_map<int, RegisteredLayoutAnimation> layoutAnimations_;
  std::unordered_map<int, bool> shouldAnimateExitingForTag_;
  std::mutex pendingConfigUpdatesMutex_;
  std::vector<LayoutAnimationConfig> pendingConfigUpdates_;
  mutable std::recursive_mutex animationsMutex_; // Protects `enteringAnimationsForNativeID_`,
  // `sharedTransitionsForNativeID_`, `sharedTransitions_`, `progressSharedTransitions_`,
  // `progressSharedTransitionsForNativeID_`, `enteringAnimations_`, `exitingAnimations_`,
  // `layoutAnimations_` and `shouldAnimateExitingForTag_`.
};

} // namespace reanimated
