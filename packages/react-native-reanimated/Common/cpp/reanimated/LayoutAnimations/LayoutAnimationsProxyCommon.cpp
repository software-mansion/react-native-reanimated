#ifdef ANDROID
#include <ReactCommon/CallInvoker.h>
#include <reanimated/Fabric/ShadowTreeCloner.h>
#endif
#include <folly/dynamic.h>
#include <react/debug/react_native_assert.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsProxyCommon.h>
#include <reanimated/LayoutAnimations/PropsDiffer.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <memory>
#include <optional>
#include <string_view>
#include <type_traits>
#include <unordered_set>
#include <utility>
#include <variant>

namespace reanimated {

#ifdef ANDROID
namespace {
const ShadowNode *findShadowNode(const ShadowNode &node, const Tag tag) {
  if (node.getTag() == tag) {
    return &node;
  }
  for (const auto &child : node.getChildren()) {
    if (const auto *result = findShadowNode(*child, tag)) {
      return result;
    }
  }
  return nullptr;
}
} // namespace
#endif

std::optional<facebook::react::SurfaceId> LayoutAnimationsProxyCommon::onTransitionProgress(
    int /*tag*/,
    double /*progress*/,
    bool /*isClosing*/,
    bool /*isGoingForward*/) {
  return std::nullopt;
}

std::optional<facebook::react::SurfaceId> LayoutAnimationsProxyCommon::onGestureCancel(int /*tag*/) {
  return std::nullopt;
}

void LayoutAnimationsProxyCommon::startSurface(
    const facebook::react::ShadowTree &shadowTree,
    std::weak_ptr<const facebook::react::MountingOverrideDelegate> mountingOverrideDelegate) {
  const auto mountingCoordinator = shadowTree.getMountingCoordinator();
  const auto baseRevision = mountingCoordinator->getBaseRevision();
  if (baseRevision.rootShadowNode) {
    const auto lock = std::unique_lock<std::recursive_mutex>(mutex);
    const auto &size = baseRevision.rootShadowNode->getLayoutMetrics().frame.size;
    window_ = {size.width, size.height};
  }
  mountingCoordinator->setMountingOverrideDelegate(std::move(mountingOverrideDelegate));
}

void LayoutAnimationsProxyCommon::surfaceDidUnmount() {
  cancelAllLayoutAnimations();
}

void LayoutAnimationsProxyCommon::clearSurfaceState() const {
  layoutAnimationOperations_.clear();
  pendingLayoutAnimations_.clear();
  updateMap_.clear();
  layoutAnimations_.clear();
  completedAnimations_.clear();
}

std::optional<SurfaceId> LayoutAnimationsProxyCommon::progressLayoutAnimation(
    const int tag,
    const jsi::Object &newStyle) {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  const auto layoutAnimationIt = layoutAnimations_.find(tag);
  if (layoutAnimationIt == layoutAnimations_.end()) {
    return {};
  }

  auto &layoutAnimation = layoutAnimationIt->second;
  if (newStyle.hasProperty(uiRuntime_, "opacity")) {
    layoutAnimation.opacity.reset();
  }

  auto rawProps = std::make_shared<RawProps>(uiRuntime_, jsi::Value(uiRuntime_, newStyle));
  if (layoutAnimation.opacity) {
    auto props = (folly::dynamic)*rawProps;
    props["opacity"] = *layoutAnimation.opacity;
    rawProps = std::make_shared<RawProps>(std::move(props));
  }
  const PropsParserContext propsParserContext{surfaceId_, *contextContainer_};
#ifdef RN_SERIALIZABLE_STATE
  rawProps = std::make_shared<RawProps>(
      folly::dynamic::merge(layoutAnimation.finalView.props->rawProps, (folly::dynamic)*rawProps));
#endif
  auto newProps = componentDescriptorRegistry_->at(layoutAnimation.finalView.componentHandle)
                      .cloneProps(propsParserContext, layoutAnimation.finalView.props, std::move(*rawProps));
  updateMap_.insert_or_assign(tag, UpdateValues{newProps, Frame(uiRuntime_, newStyle)});

  return surfaceId_;
}

void LayoutAnimationsProxyCommon::transferConfigFromNativeID(const std::string &nativeIdString, const int tag) const {
  if (nativeIdString.empty() || nativeIdString.length() > 9) {
    return;
  }

  auto nativeId = 0;
  for (const auto character : nativeIdString) {
    if (character < '0' || character > '9') {
      return;
    }
    nativeId = nativeId * 10 + character - '0';
  }

  layoutAnimationsManager_->transferConfigFromNativeID(nativeId, tag);
}

void LayoutAnimationsProxyCommon::enqueueLayoutAnimation(ManagedLayoutAnimationStart start) const {
  react_native_assert(start.config && "layout animation config is null");
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  const auto tag = start.tag;
  const auto type = start.type;
  if (const auto pendingIt = pendingLayoutAnimations_.find(tag);
      pendingIt != pendingLayoutAnimations_.end() && pendingIt->second.type == type) {
    auto &pending = std::get<ManagedLayoutAnimationStart>(layoutAnimationOperations_[pendingIt->second.operationIndex]);
    react_native_assert(!pending.buildId && !start.buildId && "a merged start has a build");
    pending.after = start.after;
    pending.parentTag = start.parentTag;
    pending.opacity = start.opacity;
    pending.config = start.config;
    return;
  }
  layoutAnimationOperations_.push_back(std::move(start));
  pendingLayoutAnimations_.insert_or_assign(tag, PendingLayoutAnimation{type, layoutAnimationOperations_.size() - 1});
}

void LayoutAnimationsProxyCommon::enqueueLayoutAnimation(ProgressLayoutAnimationStart start) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  const auto tag = start.tag;
  layoutAnimationOperations_.push_back(std::move(start));
  pendingLayoutAnimations_.try_emplace(
      tag, PendingLayoutAnimation{LayoutAnimationType::PROGRESS, layoutAnimationOperations_.size() - 1});
}

void LayoutAnimationsProxyCommon::flushLayoutAnimationOperations(std::unique_lock<std::recursive_mutex> &lock) const {
  react_native_assert(
      lock.owns_lock() && lock.mutex() == &mutex && "flushLayoutAnimationOperations requires the proxy lock");
  if (!worklets::isOnUIThread(uiScheduler_)) {
    if (!layoutAnimationOperations_.empty()) {
      requestLayoutAnimationFlush_(surfaceId_);
    }
    return;
  }
  flushLayoutAnimationOperationsLocked();
}

// iOS, and Android with accumulated raw props, write the props of an Insert to the view. The shadow props of a view
// that only moves lack the values that were written synchronously.
Props::Shared LayoutAnimationsProxyCommon::propsOfMountedView(const ShadowView &view) const {
#ifdef __APPLE__
  if (readMountedViewProps_) {
    if (auto mountedProps = readMountedViewProps_(view.tag)) {
      return mountedProps;
    }
  }
#elif defined(ANDROID)
  if (readSynchronousProps_) {
    if (const auto synchronousProps = readSynchronousProps_(view.tag); !synchronousProps.empty()) {
      return mergeSynchronousProps(view, synchronousProps);
    }
  }
#endif
  return view.props;
}

Props::Shared LayoutAnimationsProxyCommon::mergeSynchronousProps(const ShadowView &view, const folly::dynamic &props)
    const {
  auto rawProps = props;
#ifdef RN_SERIALIZABLE_STATE
  rawProps = folly::dynamic::merge(view.props->rawProps, rawProps);
#endif
  const PropsParserContext propsParserContext{view.surfaceId, *contextContainer_};
  return componentDescriptorRegistry_->at(view.componentHandle)
      .cloneProps(propsParserContext, view.props, RawProps(std::move(rawProps)));
}

// The registry broadcasts one batch to every surface proxy; entries of other surfaces are skipped here.
void LayoutAnimationsProxyCommon::applySynchronousProps(const UpdatesBatch &updatesBatch, bool /*trackInLightTree*/)
    const {
  const auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (!hasLayoutAnimationRecords()) {
    return;
  }
  for (const auto &[shadowNodeFamily, props] : updatesBatch) {
    if (shadowNodeFamily->getSurfaceId() != surfaceId_) {
      continue;
    }
    applySynchronousPropsToLayoutAnimation(shadowNodeFamily->getTag(), props);
  }
}

bool LayoutAnimationsProxyCommon::hasLayoutAnimationRecords() const {
  return !layoutAnimations_.empty() || !pendingLayoutAnimations_.empty() || !completedAnimations_.empty();
}

// A layout animation builds every frame from its own copies of the props, not from the light node.
// The copies live in the queued start, in the running record and in the frame that waits for a pull.
void LayoutAnimationsProxyCommon::applySynchronousPropsToLayoutAnimation(const Tag tag, const folly::dynamic &props)
    const {
  const bool propsIncludeOpacity = props.count("opacity") > 0;
  if (hasPendingLayoutAnimation(tag)) {
    for (auto &operation : layoutAnimationOperations_) {
      std::visit(
          [&](auto &start) {
            using Start = std::decay_t<decltype(start)>;
            if constexpr (!std::is_same_v<Start, LayoutAnimationCancellation>) {
              if (start.tag != tag) {
                return;
              }
              start.before.props = mergeSynchronousProps(start.before, props);
              start.after.props = mergeSynchronousProps(start.after, props);
              if constexpr (std::is_same_v<Start, ManagedLayoutAnimationStart>) {
                if (propsIncludeOpacity && start.opacity) {
                  start.opacity = getViewProps(start.after).opacity;
                }
              }
            }
          },
          operation);
    }
  }

  LayoutAnimation *animation = nullptr;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    animation = &it->second;
  } else if (const auto it = completedAnimations_.find(tag); it != completedAnimations_.end()) {
    animation = &it->second;
  }
  if (animation == nullptr) {
    return;
  }
  animation->finalView.props = mergeSynchronousProps(animation->finalView, props);
  animation->currentView.props = mergeSynchronousProps(animation->currentView, props);
  if (propsIncludeOpacity && animation->opacity) {
    animation->opacity = getViewProps(animation->finalView).opacity;
  }
  if (const auto it = updateMap_.find(tag); it != updateMap_.end() && it->second.newProps) {
    auto pendingView = animation->finalView;
    pendingView.props = it->second.newProps;
    it->second.newProps = mergeSynchronousProps(pendingView, props);
  }
}

ShadowView LayoutAnimationsProxyCommon::materializeLayoutAnimation(
    const Tag tag,
    const ShadowView &before,
    const ShadowView &after,
    const Tag parentTag,
    const std::optional<double> opacity,
    const LayoutAnimationType type,
    const std::shared_ptr<Serializable> &config) const {
  auto currentView = before;
  AnimatedLayoutKeys frameWrittenKeys;
  const auto activeAnimationIt = layoutAnimations_.find(tag);
  if (type != LayoutAnimationType::ENTERING) {
    if (activeAnimationIt != layoutAnimations_.end()) {
      currentView = activeAnimationIt->second.currentView;
      frameWrittenKeys = activeAnimationIt->second.frameWrittenKeys;
    } else if (const auto completedAnimationIt = completedAnimations_.find(tag);
               completedAnimationIt != completedAnimations_.end()) {
      currentView = completedAnimationIt->second.currentView;
      frameWrittenKeys = completedAnimationIt->second.frameWrittenKeys;
    }
  }

  if (activeAnimationIt != layoutAnimations_.end()) {
    updateMap_.erase(tag);
  }

  if (const auto completedAnimationIt = completedAnimations_.find(tag);
      completedAnimationIt != completedAnimations_.end()) {
    updateMap_.erase(tag);
    completedAnimations_.erase(completedAnimationIt);
  }

  layoutAnimations_.insert_or_assign(
      tag,
      LayoutAnimation{
          .finalView = after,
          .currentView = currentView,
          .startView = currentView,
          .parentTag = parentTag,
          .opacity = opacity,
          .type = type,
          .config = config,
          .frameWrittenKeys = frameWrittenKeys,
      });
  return currentView;
}

std::optional<LayoutAnimationsProxyCommon::PreparedLayoutAnimationOperation>
LayoutAnimationsProxyCommon::takeNextLayoutAnimationOperation(std::deque<LayoutAnimationOperation> &operations) const {
  if (operations.empty()) {
    return std::nullopt;
  }

  auto operation = std::move(operations.front());
  operations.pop_front();
  if (auto *managedStart = std::get_if<ManagedLayoutAnimationStart>(&operation)) {
    const auto animatedKeys = animatedLayoutKeysOf(managedStart->tag);
    managedStart->animatedKeys = {
        .originX = managedStart->animatedKeys.originX || animatedKeys.originX,
        .originY = managedStart->animatedKeys.originY || animatedKeys.originY,
        .width = managedStart->animatedKeys.width || animatedKeys.width,
        .height = managedStart->animatedKeys.height || animatedKeys.height,
    };
    managedStart->before = materializeLayoutAnimation(
        managedStart->tag,
        managedStart->before,
        managedStart->after,
        managedStart->parentTag,
        managedStart->opacity,
        managedStart->type,
        managedStart->config);
    return PreparedLayoutAnimationStart{
        .start = std::move(*managedStart),
        .window = window_,
    };
  }
  if (const auto *progressStart = std::get_if<ProgressLayoutAnimationStart>(&operation)) {
    const auto tag = progressStart->tag;
    const auto activeAnimationIt = layoutAnimations_.find(tag);
    if (activeAnimationIt != layoutAnimations_.end() &&
        activeAnimationIt->second.type != LayoutAnimationType::PROGRESS) {
      activeAnimationIt->second.type = LayoutAnimationType::PROGRESS;
      operations.push_front(std::move(operation));
      return LayoutAnimationStop{tag};
    }
    materializeLayoutAnimation(
        tag,
        progressStart->before,
        progressStart->after,
        progressStart->parentTag,
        std::nullopt,
        LayoutAnimationType::PROGRESS,
        nullptr);
    return std::monostate{};
  }
  const auto cancellation = std::get<LayoutAnimationCancellation>(operation);
  react_native_assert(cancellation.shouldStopManager);
  return LayoutAnimationStop{cancellation.tag};
}

std::vector<uint64_t> LayoutAnimationsProxyCommon::reconcileLayoutAnimationOperations(
    std::deque<LayoutAnimationOperation> &operations) const {
  std::vector<uint64_t> droppedBuildIds;
  std::unordered_set<Tag> cancelledTags;
  auto reconciled = std::deque<LayoutAnimationOperation>{};
  for (auto operationIt = operations.rbegin(); operationIt != operations.rend(); operationIt++) {
    auto &operation = *operationIt;
    if (const auto *cancellation = std::get_if<LayoutAnimationCancellation>(&operation)) {
      cancelledTags.insert(cancellation->tag);
      if (cancellation->shouldStopManager) {
        reconciled.push_front(std::move(operation));
      }
      continue;
    }
    const auto tag = std::visit([](const auto &start) { return start.tag; }, operation);
    if (!cancelledTags.contains(tag)) {
      reconciled.push_front(std::move(operation));
    } else if (const auto *managedStart = std::get_if<ManagedLayoutAnimationStart>(&operation);
               managedStart && managedStart->buildId) {
      droppedBuildIds.push_back(*managedStart->buildId);
    }
  }
  operations = std::move(reconciled);
  return droppedBuildIds;
}

void LayoutAnimationsProxyCommon::flushLayoutAnimationOperationsLocked() const {
  auto operations = std::exchange(layoutAnimationOperations_, std::deque<LayoutAnimationOperation>{});
  pendingLayoutAnimations_.clear();
  for (const auto buildId : reconcileLayoutAnimationOperations(operations)) {
    layoutAnimationsManager_->releaseBuiltLayoutAnimation(uiRuntime_, buildId);
  }
  for (auto operation = takeNextLayoutAnimationOperation(operations); operation;
       operation = takeNextLayoutAnimationOperation(operations)) {
    if (const auto *stop = std::get_if<LayoutAnimationStop>(&*operation)) {
      layoutAnimationsManager_->cancelLayoutAnimation(uiRuntime_, stop->tag);
      continue;
    }
    const auto *preparedStart = std::get_if<PreparedLayoutAnimationStart>(&*operation);
    if (!preparedStart) {
      continue;
    }
    const auto &start = preparedStart->start;

    if (start.buildId) {
      layoutAnimationsManager_->startBuiltLayoutAnimation(
          uiRuntime_, start.tag, start.type, *start.buildId, start.liveLeaves);
    } else {
      layoutAnimationsManager_->startLayoutAnimation(
          uiRuntime_,
          start.tag,
          start.type,
          layoutAnimationValues(
              start.type, start.before, start.after, preparedStart->window, start.liveLeaves, start.animatedKeys),
          start.config);
    }
  }
  if (!layoutAnimationOperations_.empty()) {
    requestLayoutAnimationFlush_(surfaceId_);
  }
}

namespace {
constexpr double LAID_OUT_NOISE = 1e-4;

// Yoga gives one laid-out length float32 noise at two places (measured: 49.904762 and 49.904755 for 131 px).
double onPixelGrid(const double value, const double scale) {
  const auto onGrid = scale > 0 ? std::round(value * scale) / scale : value;
  return std::abs(onGrid - value) < LAID_OUT_NOISE ? onGrid : value;
}
} // namespace

AnimatedLayoutKeys LayoutAnimationsProxyCommon::animatedLayoutKeysOf(const Tag tag) const {
  auto it = layoutAnimations_.find(tag);
  if (it == layoutAnimations_.end()) {
    it = completedAnimations_.find(tag);
    if (it == completedAnimations_.end()) {
      return {};
    }
  }
  const auto &current = it->second.currentView.layoutMetrics.frame;
  const auto &final = it->second.finalView.layoutMetrics.frame;
  const auto &written = it->second.frameWrittenKeys;
  const auto scale = it->second.finalView.layoutMetrics.pointScaleFactor;
  const auto offFinalPixel = [scale](const double value, const double finalValue) {
    return onPixelGrid(value, scale) != onPixelGrid(finalValue, scale);
  };
  return {
      .originX = written.originX && offFinalPixel(current.origin.x, final.origin.x),
      .originY = written.originY && offFinalPixel(current.origin.y, final.origin.y),
      .width = written.width && offFinalPixel(current.size.width, final.size.width),
      .height = written.height && offFinalPixel(current.size.height, final.size.height),
  };
}

jsi::Object LayoutAnimationsProxyCommon::layoutAnimationValues(
    const LayoutAnimationType type,
    const ShadowView &currentView,
    const ShadowView &targetView,
    const Rect window,
    const LiveLayoutLeaves &liveLeaves,
    const AnimatedLayoutKeys &animatedKeys) const {
  jsi::Object values(uiRuntime_);
  if (type == LayoutAnimationType::SHARED_ELEMENT_TRANSITION) {
    auto propsDiffer = PropsDiffer(uiRuntime_, currentView, targetView);
    values = propsDiffer.computeDiff(uiRuntime_);
  } else {
    const Snapshot current(currentView, window);
    const Snapshot target(targetView, window);
    const auto scale = targetView.layoutMetrics.pointScaleFactor;
    const auto laidOut = [scale](const double value) {
      return onPixelGrid(value, scale);
    };
    const auto isLeaf = [&liveLeaves](const std::string_view key) {
      return std::ranges::any_of(liveLeaves, [key](const LiveLayoutLeaf &leaf) { return leaf.key == key; });
    };
    const auto currentOf = [&](const std::string_view key, const bool isAnimated, const double value) {
      return isAnimated || isLeaf(key) ? value : laidOut(value);
    };
    if (type != LayoutAnimationType::ENTERING) {
      values.setProperty(uiRuntime_, "currentOriginX", currentOf("originX", animatedKeys.originX, current.x));
      values.setProperty(uiRuntime_, "currentGlobalOriginX", currentOf("originX", animatedKeys.originX, current.x));
      values.setProperty(uiRuntime_, "currentOriginY", currentOf("originY", animatedKeys.originY, current.y));
      values.setProperty(uiRuntime_, "currentGlobalOriginY", currentOf("originY", animatedKeys.originY, current.y));
      values.setProperty(uiRuntime_, "currentWidth", currentOf("width", animatedKeys.width, current.width));
      values.setProperty(uiRuntime_, "currentHeight", currentOf("height", animatedKeys.height, current.height));
    }
    if (type != LayoutAnimationType::EXITING) {
      values.setProperty(uiRuntime_, "targetOriginX", laidOut(target.x));
      values.setProperty(uiRuntime_, "targetGlobalOriginX", laidOut(target.x));
      values.setProperty(uiRuntime_, "targetOriginY", laidOut(target.y));
      values.setProperty(uiRuntime_, "targetGlobalOriginY", laidOut(target.y));
      values.setProperty(uiRuntime_, "targetWidth", laidOut(target.width));
      values.setProperty(uiRuntime_, "targetHeight", laidOut(target.height));
    }
  }
  values.setProperty(uiRuntime_, "windowWidth", window.width);
  values.setProperty(uiRuntime_, "windowHeight", window.height);
  return values;
}

void LayoutAnimationsProxyCommon::flushLayoutAnimationOperations() const {
  react_native_assert(worklets::isOnUIThread(uiScheduler_));
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  flushLayoutAnimationOperationsLocked();
}

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
ContainerSizes LayoutAnimationsProxyCommon::containerSizes() const {
  const std::lock_guard lock(mutex);
  return commonContainerSizes();
}

ContainerSizes LayoutAnimationsProxyCommon::commonContainerSizes() const {
  return {
      {"updateMap", updateMap_.size()},
      {"layoutAnimations", layoutAnimations_.size()},
      {"completedAnimations", completedAnimations_.size()},
      {"pendingLayoutAnimations", pendingLayoutAnimations_.size()},
      {"layoutAnimationOperations", layoutAnimationOperations_.size()}};
}
#endif

void LayoutAnimationsProxyCommon::cancelLayoutAnimation(const Tag tag) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  const auto cancelsPendingStart = pendingLayoutAnimations_.contains(tag);
  auto shouldStopManager = false;

  if (const auto layoutAnimationIt = layoutAnimations_.find(tag); layoutAnimationIt != layoutAnimations_.end()) {
    shouldStopManager = layoutAnimationIt->second.type != LayoutAnimationType::PROGRESS;
    updateMap_.erase(tag);
    layoutAnimations_.erase(layoutAnimationIt);
  } else if (const auto completedAnimationIt = completedAnimations_.find(tag);
             completedAnimationIt != completedAnimations_.end()) {
    updateMap_.erase(tag);
    completedAnimations_.erase(completedAnimationIt);
  }
  if (cancelsPendingStart || shouldStopManager) {
    layoutAnimationOperations_.push_back(LayoutAnimationCancellation{tag, shouldStopManager});
    pendingLayoutAnimations_.erase(tag);
  }
}

void LayoutAnimationsProxyCommon::cancelAllLayoutAnimations() const {
  std::vector<Tag> stops;
  {
    auto lock = std::unique_lock<std::recursive_mutex>(mutex);
    std::unordered_set<Tag> stoppedTags;
    for (const auto &operation : layoutAnimationOperations_) {
      if (const auto *cancellation = std::get_if<LayoutAnimationCancellation>(&operation);
          cancellation && cancellation->shouldStopManager && stoppedTags.insert(cancellation->tag).second) {
        stops.push_back(cancellation->tag);
      }
    }
    for (const auto &[tag, animation] : layoutAnimations_) {
      if (animation.type != LayoutAnimationType::PROGRESS && stoppedTags.insert(tag).second) {
        stops.push_back(tag);
      }
    }
    clearSurfaceState();
  }
  if (!stops.empty()) {
    scheduleOnUI(
        uiScheduler_,
        [layoutAnimationsManager = layoutAnimationsManager_, &uiRuntime = uiRuntime_, stops = std::move(stops)]() {
          for (const auto tag : stops) {
            layoutAnimationsManager->cancelLayoutAnimation(uiRuntime, tag);
          }
        });
  }
}

bool LayoutAnimationsProxyCommon::hasPendingLayoutAnimation(const Tag tag) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  return pendingLayoutAnimations_.contains(tag);
}

void LayoutAnimationsProxyCommon::updateLayoutAnimationTarget(
    const Tag tag,
    const ShadowView &finalView,
    const std::shared_ptr<Serializable> &config) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (const auto pendingIt = pendingLayoutAnimations_.find(tag); pendingIt != pendingLayoutAnimations_.end()) {
    if (pendingIt->second.type == LayoutAnimationType::PROGRESS) {
      return;
    }
    const auto operationIndex = pendingIt->second.operationIndex;
    react_native_assert(operationIndex < layoutAnimationOperations_.size());
    if (auto *managedStart = std::get_if<ManagedLayoutAnimationStart>(&layoutAnimationOperations_[operationIndex])) {
      managedStart->after = finalView;
      if (config) {
        managedStart->config = config;
      }
      return;
    }
    react_native_assert(false && "Pending managed layout animation not found");
  }
  if (const auto animationIt = layoutAnimations_.find(tag); animationIt != layoutAnimations_.end()) {
    animationIt->second.finalView = finalView;
    return;
  }
  react_native_assert(false && "Layout animation not found");
}

std::shared_ptr<Serializable> LayoutAnimationsProxyCommon::getRetargetLayoutAnimationConfig(const Tag tag) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (const auto pendingIt = pendingLayoutAnimations_.find(tag); pendingIt != pendingLayoutAnimations_.end()) {
    if (pendingIt->second.type != LayoutAnimationType::LAYOUT) {
      return nullptr;
    }
    const auto operationIndex = pendingIt->second.operationIndex;
    react_native_assert(operationIndex < layoutAnimationOperations_.size());
    if (const auto *start = std::get_if<ManagedLayoutAnimationStart>(&layoutAnimationOperations_[operationIndex])) {
      return start->config;
    }
    react_native_assert(false && "Pending managed layout animation not found");
  }
  if (const auto animationIt = layoutAnimations_.find(tag);
      animationIt != layoutAnimations_.end() && animationIt->second.type == LayoutAnimationType::LAYOUT) {
    return animationIt->second.config;
  }
  return nullptr;
}

bool LayoutAnimationsProxyCommon::updateEnteringAnimationTarget(const Tag tag, const ShadowView &finalView) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (const auto pendingIt = pendingLayoutAnimations_.find(tag); pendingIt != pendingLayoutAnimations_.end()) {
    if (pendingIt->second.type != LayoutAnimationType::ENTERING) {
      return false;
    }
    const auto operationIndex = pendingIt->second.operationIndex;
    react_native_assert(operationIndex < layoutAnimationOperations_.size());
    if (auto *start = std::get_if<ManagedLayoutAnimationStart>(&layoutAnimationOperations_[operationIndex])) {
      start->after = finalView;
      start->opacity = getViewProps(finalView).opacity;
      return true;
    }
    react_native_assert(false && "Pending managed layout animation not found");
  }
  if (const auto animationIt = layoutAnimations_.find(tag);
      animationIt != layoutAnimations_.end() && animationIt->second.type == LayoutAnimationType::ENTERING) {
    animationIt->second.finalView = finalView;
    if (animationIt->second.opacity) {
      animationIt->second.opacity = getViewProps(finalView).opacity;
    }
    return true;
  }
  return false;
}

std::optional<ShadowView> LayoutAnimationsProxyCommon::takeCompletedLayoutAnimationView(const Tag tag) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  const auto it = completedAnimations_.find(tag);
  if (it == completedAnimations_.end() || hasPendingLayoutAnimation(tag)) {
    return std::nullopt;
  }
  const auto &animation = it->second;
  if (animation.type != LayoutAnimationType::LAYOUT && animation.type != LayoutAnimationType::ENTERING) {
    return std::nullopt;
  }
  auto currentView = animation.currentView;
  updateMap_.erase(tag);
  completedAnimations_.erase(it);
  return currentView;
}

std::optional<ShadowView> LayoutAnimationsProxyCommon::reparentLayoutAnimation(const Tag tag, const Tag parentTag)
    const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  std::optional<ShadowView> pendingCurrentView;
  if (const auto pendingIt = pendingLayoutAnimations_.find(tag);
      pendingIt != pendingLayoutAnimations_.end() && pendingIt->second.type != LayoutAnimationType::PROGRESS) {
    const auto operationIndex = pendingIt->second.operationIndex;
    react_native_assert(operationIndex < layoutAnimationOperations_.size());
    if (auto *managedStart = std::get_if<ManagedLayoutAnimationStart>(&layoutAnimationOperations_[operationIndex])) {
      managedStart->parentTag = parentTag;
      pendingCurrentView = managedStart->before;
    } else {
      react_native_assert(false && "Pending managed layout animation not found");
    }
  }
  if (const auto animationIt = layoutAnimations_.find(tag); animationIt != layoutAnimations_.end()) {
    animationIt->second.parentTag = parentTag;
    return animationIt->second.currentView;
  }
  if (const auto completedAnimationIt = completedAnimations_.find(tag);
      completedAnimationIt != completedAnimations_.end()) {
    completedAnimationIt->second.parentTag = parentTag;
    return completedAnimationIt->second.currentView;
  }
  return pendingCurrentView;
}

std::optional<ShadowView> LayoutAnimationsProxyCommon::reparentPendingLayoutAnimations(
    const Tag tag,
    const Tag parentTag,
    const ShadowView &newView,
    const react::Point offset) const {
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (!pendingLayoutAnimations_.contains(tag)) {
    return std::nullopt;
  }
  std::optional<ShadowView> currentView;
  for (auto operationIt = layoutAnimationOperations_.rbegin(); operationIt != layoutAnimationOperations_.rend();
       operationIt++) {
    if (const auto *cancellation = std::get_if<LayoutAnimationCancellation>(&*operationIt);
        cancellation && cancellation->tag == tag) {
      break;
    }
    auto *start = std::get_if<ManagedLayoutAnimationStart>(&*operationIt);
    if (!start || start->tag != tag) {
      continue;
    }
    start->parentTag = parentTag;
    start->before.layoutMetrics.frame.origin += offset;
    start->after = newView;
    currentView = start->before;
  }
  return currentView;
}

void LayoutAnimationsProxyCommon::cleanupCompletedAnimations(
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext,
    const std::unordered_set<Tag> &preservedTags) const {
#ifdef ANDROID
  std::vector<OpacityRestoration> opacityRestorations;
#endif
  for (auto it = completedAnimations_.begin(); it != completedAnimations_.end();) {
    const auto tag = it->first;
    if (hasPendingLayoutAnimation(tag) || preservedTags.contains(tag)) {
      ++it;
      continue;
    }
    auto &animation = it->second;
    auto finalView = animation.currentView;
    if (needsFinalFrameReconciliation(animation.type)) {
      finalView.layoutMetrics = animation.finalView.layoutMetrics;
    }
    if (animation.opacity) {
#ifdef ANDROID
      opacityRestorations.push_back(OpacityRestoration{
          .shadowView = animation.finalView,
          .opacity = *animation.opacity,
      });
#else
      finalView = cloneViewWithOpacity(finalView, *animation.opacity, propsParserContext);
#endif
    }
    if (finalView.props != animation.currentView.props ||
        finalView.layoutMetrics != animation.currentView.layoutMetrics) {
      mutations.push_back(ShadowViewMutation::UpdateMutation(animation.currentView, finalView, animation.parentTag));
    }
    updateMap_.erase(tag);
    it = completedAnimations_.erase(it);
  }
#ifdef ANDROID
  if (!opacityRestorations.empty()) {
    restoreOpacityInShadowTree(std::move(opacityRestorations));
  }
#endif
}

ShadowView LayoutAnimationsProxyCommon::cloneViewWithOpacity(
    const ShadowView &shadowView,
    const double opacity,
    const PropsParserContext &propsParserContext) const {
  return cloneViewWithProps(shadowView, folly::dynamic::object("opacity", opacity), propsParserContext);
}

ShadowView LayoutAnimationsProxyCommon::cloneViewWithProps(
    const ShadowView &shadowView,
    folly::dynamic props,
    const PropsParserContext &propsParserContext) const {
  auto newView = shadowView;
#ifdef ANDROID
  props = folly::dynamic::merge(shadowView.props->rawProps, props);
#endif
  newView.props = componentDescriptorRegistry_->at(newView.componentHandle)
                      .cloneProps(propsParserContext, newView.props, RawProps(std::move(props)));
  return newView;
}

void LayoutAnimationsProxyCommon::schedulePullOnNextFrame() const {
  requestLayoutAnimationFlush_(surfaceId_);
}

void LayoutAnimationsProxyCommon::maybeUpdateWindowDimensions(const ShadowViewMutation &mutation) const {
  if (mutation.type == ShadowViewMutation::Update &&
      !std::strcmp(mutation.oldChildShadowView.componentName, RootComponentName)) {
    window_ = {
        mutation.newChildShadowView.layoutMetrics.frame.size.width,
        mutation.newChildShadowView.layoutMetrics.frame.size.height};
  }
}

#ifdef ANDROID
void LayoutAnimationsProxyCommon::scheduleCleanupPull() const {
  const std::weak_ptr<UIManager> weakUiManager = uiManager_;
  jsInvoker_->invokeAsync([weakUiManager, surfaceId = surfaceId_](jsi::Runtime &) {
    if (const auto uiManager = weakUiManager.lock()) {
      uiManager->getShadowTreeRegistry().visit(
          surfaceId, [](const ShadowTree &shadowTree) { shadowTree.notifyDelegatesOfUpdates(); });
    }
  });
}

void LayoutAnimationsProxyCommon::restoreOpacityInShadowTree(std::vector<OpacityRestoration> restorations) const {
  const std::weak_ptr<UIManager> weakUiManager = uiManager_;
  jsInvoker_->invokeAsync(
      [weakUiManager, surfaceId = surfaceId_, restorations = std::move(restorations)](jsi::Runtime &) {
        const auto uiManager = weakUiManager.lock();
        if (!uiManager) {
          return;
        }
        uiManager->getShadowTreeRegistry().visit(surfaceId, [&restorations](const ShadowTree &shadowTree) {
          shadowTree.commit(
              [&restorations](const RootShadowNode &oldRootShadowNode) -> RootShadowNode::Unshared {
                PropsMap propsMap;
                for (const auto &restoration : restorations) {
                  if (!restoration.shadowView.eventEmitter) {
                    continue;
                  }
                  const auto *node = findShadowNode(oldRootShadowNode, restoration.shadowView.tag);
                  if (!node || node->getComponentHandle() != restoration.shadowView.componentHandle ||
                      node->getEventEmitter() != restoration.shadowView.eventEmitter) {
                    continue;
                  }
                  folly::dynamic opacity = folly::dynamic::object("opacity", restoration.opacity);
                  propsMap[node->getFamilyShared()].emplace_back(std::move(opacity));
                }
                return propsMap.empty() ? nullptr : cloneShadowTreeWithNewProps(oldRootShadowNode, propsMap);
              },
              {});
        });
      });
}
#endif

} // namespace reanimated
