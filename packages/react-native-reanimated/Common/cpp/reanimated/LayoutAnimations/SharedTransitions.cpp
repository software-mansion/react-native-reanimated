#include <folly/dynamic.h>
#include <react/renderer/components/rnreanimated/Props.h>
#include <react/renderer/components/scrollview/ScrollViewState.h>
#include <reanimated/CSS/common/transforms/TransformMatrix3D.h>
#include <reanimated/Compat/ReactNativeDebug.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsProxy.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsUtils.h>
#include <reanimated/LayoutAnimations/SharedTransitionValuesFactory.h>
#include <reanimated/Tools/FeatureFlags.h>
#include <reanimated/Tools/ReanimatedSystraceSection.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <limits>
#include <ranges>
#include <string>
#include <unordered_set>
#include <utility>

namespace reanimated {

namespace {
// A screen that UIKit presents enters the window in less time than this.
constexpr auto kTargetWindowWait = std::chrono::milliseconds(500);
} // namespace

#ifdef ANDROID
namespace {
// The style props that SharedTransitionValuesFactory animates, without the opacity that ownCarrierView sets.
constexpr std::array kAnimatedStyleProps{
    "backgroundColor",
    "transformOrigin",
    "boxShadow",
    "shadowColor",
    "shadowOffset",
    "shadowOpacity",
    "shadowRadius",
    "elevation",
    "borderRadius",
    "borderTopLeftRadius",
    "borderTopRightRadius",
    "borderBottomLeftRadius",
    "borderBottomRightRadius",
    "borderTopStartRadius",
    "borderTopEndRadius",
    "borderBottomStartRadius",
    "borderBottomEndRadius",
    "borderEndEndRadius",
    "borderEndStartRadius",
    "borderStartEndRadius",
    "borderStartStartRadius",
    "borderWidth",
    "borderLeftWidth",
    "borderRightWidth",
    "borderTopWidth",
    "borderBottomWidth",
    "borderColor",
    "borderLeftColor",
    "borderRightColor",
    "borderTopColor",
    "borderBottomColor",
};
} // namespace
#endif

namespace {
double exitEndProgress(const ContentExit &exit) {
  double end = 0;
  for (const auto &[_, child] : exit.children) {
    end = std::max(end, child.table ? child.table->endProgress() : 0);
  }
  return exit.children.empty() ? 1 : end;
}

// A progress after the end of the table shows the last sample, so it keeps the mounted style.
std::optional<double> exitProgressOf(const ContentChild &child, const double progress) {
  if (!child.table) {
    return std::nullopt;
  }
  return std::min(progress, child.table->endProgress());
}

std::shared_ptr<const ContentExitTable>
readContentExitTable(jsi::Runtime &rt, const jsi::Object &table, const std::size_t intervals) {
  auto buffer = table.getPropertyAsObject(rt, "samples").getPropertyAsObject(rt, "buffer").getArrayBuffer(rt);
  const auto *samples = reinterpret_cast<const double *>(buffer.data(rt));
  return ContentExitTable::create(
      std::vector<double>(samples, samples + buffer.size(rt) / sizeof(double)),
      ContentExitTableLayout{
          .hasGeometry = table.getProperty(rt, "hasGeometry").getBool(),
          .hasOriginX = table.getProperty(rt, "hasOriginX").getBool(),
          .hasOriginY = table.getProperty(rt, "hasOriginY").getBool(),
          .intervals = intervals,
          .endProgress = table.getProperty(rt, "endProgress").asNumber(),
      });
}

std::vector<std::shared_ptr<const ContentExitTable>> readContentExitTables(jsi::Runtime &rt, const jsi::Value &value) {
  const auto result = value.asObject(rt);
  const auto intervalCount = result.getProperty(rt, "intervals").asNumber();
  if (!(intervalCount >= 1 && intervalCount <= std::numeric_limits<std::uint32_t>::max())) {
    return {};
  }
  const auto intervals = static_cast<std::size_t>(intervalCount);
  const auto tablesArray = result.getPropertyAsObject(rt, "tables").asArray(rt);
  const auto tableCount = tablesArray.size(rt);
  std::vector<std::shared_ptr<const ContentExitTable>> tables;
  tables.reserve(tableCount);
  for (std::size_t i = 0; i < tableCount; i++) {
    tables.push_back(readContentExitTable(rt, tablesArray.getValueAtIndex(rt, i).asObject(rt), intervals));
  }
  const auto indices = result.getPropertyAsObject(rt, "tableOfChild").asArray(rt);
  std::vector<std::shared_ptr<const ContentExitTable>> tableOfChild(indices.size(rt));
  for (std::size_t i = 0; i < tableOfChild.size(); i++) {
    const auto index = indices.getValueAtIndex(rt, i).asNumber();
    if (index >= 0 && index < static_cast<double>(tableCount)) {
      tableOfChild[i] = tables[static_cast<std::size_t>(index)];
    }
  }
  return tableOfChild;
}

bool isQueuedOrRunning(const LayoutAnimationPhase phase) {
  return phase == LayoutAnimationPhase::QUEUED || phase == LayoutAnimationPhase::RUNNING;
}

bool isOutOfWindow(const NativeViewPlacement::Kind kind) {
  return kind == NativeViewPlacement::Kind::OffWindow || kind == NativeViewPlacement::Kind::OffWindowOutsideReactParent;
}
} // namespace

// MARK: Shared Element Transitions

// A boundary is active when its `isActive` prop (controlled from JS,
// e.g. with `useIsFocused`) is true and it's not currently exiting.
std::shared_ptr<LightNode> LayoutAnimationsProxy::findActiveBoundary(const std::shared_ptr<LightNode> &node) const {
  if (node->isExiting()) {
    return nullptr;
  }
  if (isSETBoundary(node) && isBoundaryActive(node)) {
    return node;
  }
  for (const auto &child : std::views::reverse(node->children)) {
    auto top = findActiveBoundary(child);
    if (top) {
      return top;
    }
  }

  return nullptr;
}

// The boundaries of a screen below the top one are inactive. The platform shows only one tab of a tab navigator.
std::shared_ptr<LightNode> LayoutAnimationsProxy::findBoundaryGuess(
    const std::shared_ptr<LightNode> &node,
    const std::shared_ptr<LightNode> &screen) const {
  std::shared_ptr<LightNode> result = nullptr;

  if (node->isExiting()) {
    return result;
  }
  if (isSETBoundary(node) && isShownBy(node, screen)) {
    result = node;
  }
  for (const auto &child : std::views::reverse(node->children)) {
    auto top = findBoundaryGuess(child, screen);
    if (top) {
      return top;
    }
  }

  return result;
}

// A back gesture shows the boundary that was on top when the screen was covered, for example the page of a pager.
std::shared_ptr<LightNode> LayoutAnimationsProxy::findRevealedBoundary(const std::shared_ptr<LightNode> &screen) const {
  if (const auto it = coveredTopBoundaries_.find(screen->current.tag); it != coveredTopBoundaries_.end()) {
    const auto boundary = it->second.lock();
    if (isLightNodeMapped(boundary) && !boundary->isExiting() && isInSubtree(boundary, screen) &&
        isShownBy(boundary, screen)) {
      return boundary;
    }
  }
  return findBoundaryGuess(screen, screen);
}

// The platform detaches the tabs that a screen does not show. A native stack keeps the whole screen out of the window
// until its back transition starts, and the tab that the screen shows stays in it.
bool LayoutAnimationsProxy::isShownBy(
    const std::shared_ptr<LightNode> &boundary,
    const std::shared_ptr<LightNode> &screen) const {
  const auto kind = nativePlacementKind(boundary, screen);
  return kind != NativeViewPlacement::Kind::OffWindowOutsideReactParent &&
      kind != NativeViewPlacement::Kind::DifferentWindow;
}

void LayoutAnimationsProxy::rememberCoveredTopBoundary(
    const std::shared_ptr<LightNode> &beforeTopScreen,
    const std::shared_ptr<LightNode> &afterTopScreen) const {
  if (beforeTopScreen == afterTopScreen || !isLightNodeMapped(beforeTopScreen)) {
    return;
  }
  for (auto screen = findParentRNSScreen(beforeTopScreen); screen; screen = findParentRNSScreen(screen)) {
    if (afterTopScreen && isInSubtree(afterTopScreen, screen)) {
      return;
    }
    coveredTopBoundaries_[screen->current.tag] = beforeTopScreen;
  }
}

// Without sharedTags, collects the shared elements of the whole screen.
void LayoutAnimationsProxy::findSharedElements(
    const std::shared_ptr<LightNode> &screen,
    BeforeOrAfter index,
    const std::optional<std::unordered_set<SharedTag>> &sharedTags,
    TransactionMeta &transaction) const {
  if (!sharedTags) {
    findSharedElementsOnScreen(screen, index, transaction);
  } else if (!sharedTags->empty()) {
    findSharedElementsWithTags(screen, index, *sharedTags, transaction);
  }
}

void LayoutAnimationsProxy::findSharedElementsOnScreen(
    const std::shared_ptr<LightNode> &node,
    BeforeOrAfter index,
    TransactionMeta &transaction) const {
  if (node->isExiting()) {
    return;
  }
  if (const auto sharedTag = findSharedTag(node->current)) {
    collectSharedElement(node, *sharedTag, index, transaction);
  }
  for (auto &child : node->children) {
    findSharedElementsOnScreen(child, index, transaction);
  }
}

// Collects the same views, in the same order, as findSharedElementsOnScreen, but only for sharedTags.
void LayoutAnimationsProxy::findSharedElementsWithTags(
    const std::shared_ptr<LightNode> &screen,
    BeforeOrAfter index,
    const std::unordered_set<SharedTag> &sharedTags,
    TransactionMeta &transaction) const {
  struct Element {
    std::vector<int> positions;
    std::shared_ptr<LightNode> node;
    SharedTag sharedTag;
  };
  std::vector<Element> elements;
  {
    auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
    const auto &nameToTags = sharedTransitionManager_->nameToTags_;
    for (const auto &sharedTag : sharedTags) {
      const auto tagsIt = nameToTags.find(sharedTag);
      if (tagsIt == nameToTags.end()) {
        continue;
      }
      for (const auto tag : tagsIt->second) {
        const auto nodeIt = lightNodes_.find(tag);
        if (nodeIt == lightNodes_.end() || !isViewKind(nodeIt->second->current)) {
          continue;
        }
        if (auto positions = childPositionsFrom(screen, nodeIt->second)) {
          elements.push_back({std::move(*positions), nodeIt->second, sharedTag});
        }
      }
    }
  }
  std::ranges::sort(elements, std::ranges::less{}, &Element::positions);
  for (const auto &[_, node, sharedTag] : elements) {
    collectSharedElement(node, sharedTag, index, transaction);
  }
}

void LayoutAnimationsProxy::collectSharedElement(
    const std::shared_ptr<LightNode> &node,
    const SharedTag &sharedTag,
    BeforeOrAfter index,
    TransactionMeta &transaction) const {
  if (const auto staleTag = staleSynchronousProps_.find(node, LayoutAnimationType::SHARED_ELEMENT_TRANSITION)) {
    transaction.staleSnapshots[node->current.tag] = *staleTag;
  }
  resolveLightNodeProps(node);
  const bool useViewsOnScreen = index == BEFORE;
  ShadowView copy;
  std::optional<Transform> newTransform;
  std::vector<react::Point> absolutePositions;
  std::vector<Ancestor> ancestors;
  auto &collectedTransition = transaction.transitionMap[sharedTag];
  auto &transition = collectedTransition.transition;
  auto &[snapshot, parentTag, transform, ancestorOpacity, clip] = transition;
  int indexNum = static_cast<int>(index);
  const auto *carried =
      useViewsOnScreen && node->placement() == CarrierPlacement::AT_ROOT ? runOfCarrier(node) : nullptr;
  if (carried) {
    copy = carrierViewOnScreen(*carried);
    ancestorOpacity[indexNum] = 1;
    clip[indexNum] = carrierClipOnScreen(*carried);
  } else {
    copy = useViewsOnScreen ? viewOnScreen(node) : node->current;
    absolutePositions = getAbsolutePositionsForRootPathView(node, useViewsOnScreen);
    copy.layoutMetrics.frame.origin = absolutePositions[0];
    ancestors = collectAncestors(node, useViewsOnScreen);
    newTransform = parseParentTransforms(ancestors, absolutePositions);
    parseAncestorOpacityAndClip(ancestors, absolutePositions, ancestorOpacity[indexNum], clip[indexNum]);
  }

  const auto &parent = node->parent.lock();
  react_native_assert(parent && "Parent node is nullptr");

  transform[indexNum] = std::move(newTransform);
  snapshot[indexNum] = copy;
  parentTag[indexNum] = parent->current.tag;
  collectedTransition.nodes[indexNum] = node;
  collectedTransition.absolutePositions[indexNum] = std::move(absolutePositions);
  collectedTransition.ancestors[indexNum] = std::move(ancestors);

  if (parentTag[BEFORE] && parentTag[AFTER]) {
    transaction.transitions.emplace_back(sharedTag, collectedTransition);
  } else if (parentTag[AFTER]) {
    transaction.restoreRequests.push_back({sharedTag, node});
  }
}

std::optional<SharedTag> LayoutAnimationsProxy::findSharedTag(const ShadowView &view) const {
  if (!isViewKind(view) || !sharedTransitionManager_->hasNames()) {
    return std::nullopt;
  }
  auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
  const auto it = sharedTransitionManager_->tagToName_.find(view.tag);
  if (it == sharedTransitionManager_->tagToName_.end()) {
    return std::nullopt;
  }
  return it->second;
}

void LayoutAnimationsProxy::resolveTransitionLifecycle(
    TransactionMeta &transaction,
    const ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  bool popSettledThisPull = false;
  if (uncommittedScreenPop_) {
    const bool gestureCancelled = uncommittedScreenPop_->cancelled && uncommittedScreenPop_->sourceScreen;
    if (!settleUncommittedScreenPop(transaction, propsParserContext)) {
      return;
    }
    popSettledThisPull = true;
    if (gestureCancelled && transition_ && !transition_->sourceScreen) {
      // A deferred-source transition inside a cancelled gesture's settle window is that same
      // gesture reversing; its cancel was already consumed by the uncommitted pop.
      transition_->state = TransitionState::CANCELLED;
      transition_->updated = true;
    } else {
      resolveDeferredSourceScreen();
    }
  }
  if (!transition_) {
    return;
  }
  handleProgressTransition(transaction, mutations, propsParserContext, popSettledThisPull);
}

bool LayoutAnimationsProxy::settleUncommittedScreenPop(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  uncommittedScreenPop_->cancelled |= transaction.surfaceDropped;
  if (uncommittedScreenPop_->sourceScreen && !uncommittedScreenPop_->cancelled) {
    return false;
  }
  if (uncommittedScreenPop_->sourceScreen) {
    restoreCancelledProgressTransition(uncommittedScreenPop_->endpoints, transaction, propsParserContext);
  }
  for (auto &config : uncommittedScreenPop_->progressCallbacks) {
    scheduleSharedTransitionCallback(std::move(config), !uncommittedScreenPop_->cancelled);
  }
  topScreen_ = findActiveBoundary(lightNodes_.at(surfaceId_));
  uncommittedScreenPop_.reset();
  return true;
}

void LayoutAnimationsProxy::restoreCancelledProgressTransition(
    const std::vector<ProgressTransitionEndpoint> &endpoints,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  for (const auto &[sharedTag, source, target, targetWasHidden] : endpoints) {
    const bool sourceMapped = isLightNodeMapped(source);
    if (sourceMapped) {
      transaction.restoreRequests.push_back({sharedTag, source});
    }
    const bool sourceSurvives = sourceMapped && source->presence() != ReactPresence::REMOVED && !source->isExiting();
    if (!targetWasHidden || !sourceSurvives || findSharedTag(source->current) != sharedTag) {
      transaction.restoreRequests.push_back({sharedTag, target});
      continue;
    }
    if (!isLightNodeMapped(target) || target->presence() == ReactPresence::REMOVED || target->isExiting() ||
        target->isCarrier() || isInSharedTransition(target) || findSharedTag(target->current) != sharedTag) {
      continue;
    }
    std::erase_if(transaction.restoreRequests, [&](const RestoreRequest &request) {
      return request.sharedTag == sharedTag && withShownEndpoint(request).node == target;
    });
    resolveLightNodeProps(target);
    const auto parent = target->parent.lock();
    if (!parent) {
      continue;
    }
    const auto &view = viewOnScreen(target);
    hideInSharedElement(sharedTag, target);
    transaction.filteredMutations.push_back(createPropsUpdate(
        view, cloneViewWithoutOpacity(view, propsParserContext), parent->current.tag, propsParserContext));
  }
}

// A gesture that starts while the previous one still awaits its source
// removal cannot know its own source screen until topScreen_ is recomputed.
void LayoutAnimationsProxy::resolveDeferredSourceScreen() const {
  const bool needsSourceScreen = transition_ && !transition_->sourceScreen &&
      (transition_->state == TransitionState::START || transition_->state == TransitionState::END);
  if (!needsSourceScreen) {
    return;
  }
  const auto sourceScreen =
      topScreen_ && transition_->targetScreen ? findScreenInStackOf(topScreen_, transition_->targetScreen) : nullptr;
  if (!sourceScreen || !visibleScreens_.contains(sourceScreen->current.tag) ||
      sourceScreen->current.tag == transition_->targetScreen->current.tag) {
    transition_->state = TransitionState::CANCELLED;
    transition_->updated = true;
    return;
  }
  transition_->sourceScreen = sourceScreen;
}

void LayoutAnimationsProxy::handleProgressTransition(
    TransactionMeta &transaction,
    const ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext,
    const bool popSettledThisPull) const {
  if (!transition_->updated) {
    return;
  }
  if (transition_->state == TransitionState::START && !mutations.empty() && !popSettledThisPull) {
    schedulePullOnNextFrame();
    return;
  }
  transition_->updated = false;

  if (transition_->state == TransitionState::START) {
    const auto beforeTopScreen = topScreen_;
    const auto afterTopScreen = findRevealedBoundary(transition_->targetScreen);
    if (!transition_->sourceScreen || !transition_->targetScreen ||
        transition_->sourceScreen->current.tag == transition_->targetScreen->current.tag || !beforeTopScreen ||
        !isInSubtree(beforeTopScreen, transition_->sourceScreen) || !afterTopScreen ||
        beforeTopScreen == afterTopScreen) {
      transition_->state = TransitionState::CANCELLED;
    } else {
      findSharedElementsOnScreen(beforeTopScreen, BEFORE, transaction);
      findSharedElementsOnScreen(afterTopScreen, AFTER, transaction);

      filterSharedTransitionStarts(transaction, propsParserContext);
      const auto hiddenBefore = hiddenViewTags();
      for (const auto &[sharedTag, collectedTransition] : transaction.transitions) {
        const auto &[source, target] = collectedTransition.nodes;
        if (source && target) {
          transition_->endpoints.push_back(
              {sharedTag, source, target, hiddenBefore.contains(target->current.tag) || target->isCarrier()});
        }
      }

      adjustForNativePlacement(transaction.transitions);
      for (auto &[sharedTag, collectedTransition] : transaction.transitions) {
        auto &transition = collectedTransition.transition;
        auto &[before, after] = transition.snapshot;
        const auto &[beforeNode, afterNode] = collectedTransition.nodes;
        react_native_assert(beforeNode && "Shared transition source not found");
        react_native_assert(afterNode && "Shared transition target not found");
        if (!beforeNode || !afterNode) {
          continue;
        }
        const bool sourceDrawsWithinFrame = drawsWithinFrame(before, transition.transform[BEFORE]);
        const auto *continuingRun =
            continueSharedTransitionRun(sharedTag, collectedTransition.nodes, transaction, propsParserContext);
        const bool clipped =
            prepareSharedTransition(collectedTransition, continuingRun, sourceDrawsWithinFrame, propsParserContext);
        warnIfSnapshotIsStale(before, transaction);
        warnIfSnapshotIsStale(after, transaction);

        const auto config = layoutAnimationsManager_->getLayoutAnimationConfig(
            before.tag, LayoutAnimationType::SHARED_ELEMENT_TRANSITION_PROGRESS);
        const auto sharedTransitionConfig = layoutAnimationsManager_->getSharedTransitionConfig(before.tag);
        const bool endsAtStart = transition_->progress == 1;
        auto &run = startSharedTransitionRun(
            before,
            clipped && !endsAtStart ? &transition.clip[BEFORE] : nullptr,
            sourceDrawsWithinFrame,
            sharedTag,
            collectedTransition.nodes,
            config,
            SharedTransitionDriver::GESTURE,
            sharedTransitionConfig ? sharedTransitionConfig->contentAnimation : std::nullopt,
            sharedTransitionConfig ? sharedTransitionConfig->callback : nullptr,
            transaction,
            propsParserContext);
        restartContentExit(run);
        moveClipTo(run, transition.clip[AFTER]);

        const auto target = targetInCarrierSpace(run, after, propsParserContext);
        startProgressTransition(
            run.carrier,
            run.carrierStartView,
            asCarrierView(target, run.carrier, propsParserContext),
            carrierFrameProps(run, target, carrierViewOnScreen(run), propsParserContext),
            config);
      }
      hideTransitioningViews(BEFORE, transaction, propsParserContext);
      hideTransitioningViews(AFTER, transaction, propsParserContext);
    }
  }

  if (transition_->state == TransitionState::START) {
    transition_->state = transition_->progress == 1 ? TransitionState::END : TransitionState::ACTIVE;
  }
  if (transition_->state == TransitionState::END || transition_->state == TransitionState::CANCELLED) {
    std::vector<std::shared_ptr<Serializable>> progressCallbacks;
    for (auto &run : activeSharedTransitionRuns()) {
      if (run.driver == SharedTransitionDriver::GESTURE && run.callback) {
        progressCallbacks.push_back(std::exchange(run.callback, nullptr));
      }
    }
    for (auto &[_, run] : sharedTransitionRuns_) {
      if (run.lifecycle == SharedTransitionLifecycle::ACTIVE && run.driver == SharedTransitionDriver::GESTURE) {
        finishSharedTransition(run, transaction, propsParserContext, transition_->state == TransitionState::END);
      }
    }
    if (transition_->state == TransitionState::END) {
      react_native_assert(!uncommittedScreenPop_ && "Previous screen pop not settled");
      react_native_assert(transition_->sourceScreen && "Shared transition source not found");
      if (transition_->sourceScreen) {
        uncommittedScreenPop_ = UncommittedScreenPop{
            transition_->sourceScreen, std::move(transition_->endpoints), std::move(progressCallbacks)};
      }
    } else {
      for (auto &config : progressCallbacks) {
        scheduleSharedTransitionCallback(std::move(config), false);
      }
      topScreen_ = findActiveBoundary(lightNodes_.at(surfaceId_));
      restoreCancelledProgressTransition(transition_->endpoints, transaction, propsParserContext);
    }
    transition_.reset();
  }
}

// Called from onTransitionProgress on the UI thread. pullTransaction can run off the UI thread, so it must not call
// worklets.
void LayoutAnimationsProxy::applyProgressAnimations() {
  for (const auto &run : activeSharedTransitionRuns()) {
    if (run.driver != SharedTransitionDriver::GESTURE) {
      continue;
    }
    const auto tag = run.carrier->current.tag;
    if (layoutAnimationPhase(tag) == LayoutAnimationPhase::QUEUED) {
      continue;
    }
    const auto layoutAnimationIt = layoutAnimations_.find(tag);
    if (layoutAnimationIt == layoutAnimations_.end() ||
        layoutAnimationIt->second.type != LayoutAnimationType::SHARED_ELEMENT_TRANSITION_PROGRESS) {
      continue;
    }
    auto &layoutAnimation = layoutAnimationIt->second;
    if (const auto &contentExit = run.contentExit) {
      const auto &[from, to] = contentExit->range;
      layoutAnimation.contentProgress = from + transition_->progress * (to - from);
    }
    if (run.clip) {
      layoutAnimation.clipProgress = transition_->progress;
    }
    react_native_assert(layoutAnimation.config && "Progress shared transition without a progress animation");
    if (!layoutAnimation.config) {
      continue;
    }
    auto values =
        SharedTransitionValuesFactory(uiRuntime_).create(layoutAnimation.startView, layoutAnimation.finalView);
    if (run.clip) {
      setClipValues(uiRuntime_, values, run.clip->range);
    }
    values.setProperty(uiRuntime_, "windowWidth", window_.width);
    values.setProperty(uiRuntime_, "windowHeight", window_.height);
    const auto progressAnimation =
        layoutAnimation.config->toJSValue(uiRuntime_).asObject(uiRuntime_).asFunction(uiRuntime_);
    auto style = jsi::Value::undefined();
    LayoutAnimationsManager::runGuardedOnUIRuntime(uiRuntime_, "progressAnimation", [&](jsi::Runtime &rt) {
      style = progressAnimation.call(rt, values, transition_->progress);
    });
    if (style.isObject()) {
      progressLayoutAnimation(tag, style.asObject(uiRuntime_));
    }
  }
}

void LayoutAnimationsProxy::finishCallback(SharedTransitionRun &run, const bool finished) const {
  if (auto callback = std::exchange(run.callback, nullptr)) {
    scheduleSharedTransitionCallback(std::move(callback), finished);
  }
}

void LayoutAnimationsProxy::scheduleSharedTransitionCallback(
    std::shared_ptr<Serializable> callback,
    const bool finished) const {
  scheduleOnNextUIFrame_([weakRuntime = uiRuntimeWeak_, callback = std::move(callback), finished]() {
    const auto runtime = weakRuntime.lock();
    if (!runtime) {
      return;
    }
    auto &uiRuntime = getJSIRuntimeFromWorkletRuntime(runtime);
    LayoutAnimationsManager::runGuardedOnUIRuntime(uiRuntime, "sharedTransitionCallback", [&](jsi::Runtime &rt) {
      callback->toJSValue(rt).asObject(rt).asFunction(rt).call(rt, finished);
    });
  });
}

void LayoutAnimationsProxy::skipSharedTransition(
    const SharedTag &sharedTag,
    const CollectedTransition &collected,
    std::shared_ptr<Serializable> callback,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  endSharedTransitionOf(sharedTag, transaction, propsParserContext);
  for (const auto &node : collected.nodes) {
    if (node) {
      if (node->isCarrier()) {
        runOfCarrier(node)->restoreCarrierOnFinish = true;
      } else {
        transaction.restoreRequests.push_back({sharedTag, node});
      }
    }
  }
  if (callback) {
    scheduleSharedTransitionCallback(std::move(callback), false);
  }
}

// On Android, a layout root other than the surface root shows its children at its own origin, for example in the
// window of a Modal.
bool LayoutAnimationsProxy::isLayoutRoot([[maybe_unused]] const std::shared_ptr<LightNode> &node) const {
#ifdef ANDROID
  return node->current.tag != surfaceId_ && node->current.traits.check(ShadowNodeTraits::Trait::RootNodeKind);
#else
  return false;
#endif
}

// A run moves its carrier in one layout root, so a carrier at the root stays in the layout root of its start.
std::shared_ptr<LightNode> LayoutAnimationsProxy::layoutRootOf(const std::shared_ptr<LightNode> &node) const {
  auto current = node;
  while (current->placement() != CarrierPlacement::AT_ROOT) {
    auto parent = current->parent.lock();
    if (!parent) {
      return lightNodes_.at(surfaceId_);
    }
    if (isLayoutRoot(parent)) {
      return parent;
    }
    current = parent;
  }
  return carrierPlacements_.hostOf(current);
}

// A run cannot leave its layout root, so a view hidden in another layout root stays hidden only when a view of its
// shared tag is in the same layout root.
bool LayoutAnimationsProxy::hasSharedViewInLayoutRoot(
    const SharedTag &sharedTag,
    const std::shared_ptr<LightNode> &node,
    const std::unordered_map<Tag, SharedTag> &tagToName,
    std::unordered_map<SharedTag, std::vector<Tag>> &tagsBySharedTag) const {
  const auto layoutRoot = layoutRootOf(node);
  if (layoutRoot->current.tag == surfaceId_) {
    return true;
  }
  if (tagsBySharedTag.empty()) {
    for (const auto &[tag, name] : tagToName) {
      tagsBySharedTag[name].push_back(tag);
    }
  }
  const auto tagsIt = tagsBySharedTag.find(sharedTag);
  if (tagsIt == tagsBySharedTag.end()) {
    return false;
  }
  return std::ranges::any_of(tagsIt->second, [&](const Tag tag) {
    const auto nodeIt = lightNodes_.find(tag);
    return tag != node->current.tag && nodeIt != lightNodes_.end() && nodeIt->second && !nodeIt->second->isExiting() &&
        layoutRootOf(nodeIt->second) == layoutRoot;
  });
}

void LayoutAnimationsProxy::filterSharedTransitionStarts(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  std::erase_if(transaction.transitions, [&](const auto &entry) {
    const auto &[sharedTag, collected] = entry;
    const auto sourceTag = collected.transition.snapshot[BEFORE].tag;
    const auto config = layoutAnimationsManager_->getSharedTransitionConfig(sourceTag);
    const auto &source = collected.nodes[BEFORE];
    const auto &target = collected.nodes[AFTER];
    // The carrier of a run shows its target until it lands. A held start that goes back to its source ends.
    const auto *activeRun = activeSharedTransitionRun(sharedTag);
    const bool reversesHeldStart = activeRun && activeRun->source == target && activeRun->holdsStart() &&
        hasPendingLayoutAnimation(activeRun->carrier->current.tag);
    const bool continuesRun = activeRun && activeRun->target == source && !reversesHeldStart;
    const bool sourceOffWindow = !continuesRun && isOffWindow(source);
    if (config && !sourceOffWindow && !isInOtherWindow(target) && layoutRootOf(source) == layoutRootOf(target)) {
      return false;
    }
    skipSharedTransition(sharedTag, collected, config ? config->callback : nullptr, transaction, propsParserContext);
    return true;
  });
}

// A built-in timed transition aims at the target as it is now. A commit or a synchronous update can move the target.
bool LayoutAnimationsProxy::followSharedTransitionTargets(
    const PropsParserContext &propsParserContext,
    const bool onlyPlacedNatively) const {
  bool moved = false;
  for (auto &run : activeSharedTransitionRuns()) {
    if (!onlyPlacedNatively || run.targetPlacedNatively.value_or(true) || run.targetOffWindow) {
      moved = followSharedTransitionTarget(run, propsParserContext) || moved;
    }
  }
  return moved;
}

bool LayoutAnimationsProxy::followSharedTransitionTarget(
    SharedTransitionRun &run,
    const PropsParserContext &propsParserContext) const {
  auto *animation = liveGeometryAnimation(run);
  if (!animation || !hasLiveTarget(run)) {
    return false;
  }
  bool placedNatively = false;
  AncestorClip clip;
  Float ancestorOpacity = 1;
  auto target = targetInCarrierSpace(
      run, targetOnScreen(run, propsParserContext, placedNatively, &clip, &ancestorOpacity), propsParserContext);
  run.targetPlacedNatively = placedNatively;
  const bool clipMoved = run.clip && run.clip->range.to != clip;
  if (clipMoved) {
    run.clip->range.to = clip;
  }
  const auto &finalView = animation->finalView;
  // Only the ancestors change the opacity at the end of the run. A nested carrier is drawn by its ancestors.
  if (run.carrier->placement() == CarrierPlacement::NESTED || ancestorOpacity == run.targetAncestorOpacity) {
    target = cloneViewWithOpacity(target, getViewProps(finalView).opacity, propsParserContext);
  } else {
    run.targetAncestorOpacity = ancestorOpacity;
  }
  if (finalView.layoutMetrics == target.layoutMetrics &&
      getViewProps(finalView).transform == getViewProps(target).transform &&
      getViewProps(finalView).transformOrigin == getViewProps(target).transformOrigin &&
      getViewProps(finalView).opacity == getViewProps(target).opacity) {
    if (clipMoved && animation->geometryProgress) {
      writeSharedTransitionGeometry(run.carrier->current.tag, *animation);
    }
    return clipMoved;
  }
  animation->finalView = withGeometryOf(finalView, target, propsParserContext);
  if (animation->geometryProgress) {
    writeSharedTransitionGeometry(run.carrier->current.tag, *animation);
  }
  return true;
}

void LayoutAnimationsProxy::followTargetsPlacedNatively() const {
  if constexpr (StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    const PropsParserContext propsParserContext{surfaceId_, *contextContainer_};
    if (followSharedTransitionTargets(propsParserContext, true)) {
      schedulePullOnNextFrame();
    }
  }
}

// A completed carrier that waits to land follows its target too.
LayoutAnimation *LayoutAnimationsProxy::liveGeometryAnimation(const SharedTransitionRun &run) const {
  auto *animation = timedAnimation(run);
  return animation && (animation->geometryProgress || run.followsTarget) ? animation : nullptr;
}

LayoutAnimation *LayoutAnimationsProxy::timedAnimation(const SharedTransitionRun &run) const {
  const auto tag = run.carrier->current.tag;
  if (run.driver != SharedTransitionDriver::TIME || layoutAnimationPhase(tag) == LayoutAnimationPhase::QUEUED) {
    return nullptr;
  }
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    return &it->second;
  }
  if (const auto it = completedAnimations_.find(tag); it != completedAnimations_.end() && !it->second.shouldRemove) {
    return &it->second.animation;
  }
  return nullptr;
}

// The platform gives a target that is not in its window yet its frame in later commits. A run that follows its target
// takes that frame without a restart.
bool LayoutAnimationsProxy::followsWithoutRestart(const SharedTransitionRun &run, const ShadowView &carrierTarget)
    const {
  return run.followsTarget && run.targetOffWindow &&
      !SharedTransitionValuesFactory::hasAnimatedChanges(
             getViewProps(carrierAnimation(run).finalView), getViewProps(carrierTarget), false);
}

// A nested carrier moves with its parent carrier.
void LayoutAnimationsProxy::moveWithScrolledTargets() const {
  for (auto &run : activeSharedTransitionRuns()) {
    if (!run.movesPathWithScroll() || run.carrier->placement() == CarrierPlacement::NESTED || !hasLiveTarget(run)) {
      continue;
    }
    if (auto *animation = timedAnimation(run)) {
      moveWithScrolledTarget(run, *animation);
    }
  }
}

void LayoutAnimationsProxy::moveWithScrolledTarget(SharedTransitionRun &run, LayoutAnimation &animation) const {
  auto targetScroll = scrollPositionsOf(run.target);
  if (targetScroll == run.targetScroll) {
    return;
  }
  const auto ancestry = ancestryOf(run);
  const auto distance = scrolledDistance(run, ancestry);
  run.targetScroll = std::move(targetScroll);
  if (run.clip) {
    run.clip->range.from.frame.origin += distance;
    run.clip->range.to = targetClipOf(run, ancestry);
  }
  moveLayoutAnimationPath(run.carrier->current.tag, animation, distance);
}

// A built-in run reads the props of its target and of the parents of its target in each frame.
void LayoutAnimationsProxy::markViewsFollowedBySharedTransitions() const {
  synchronousBatch_++;
  if constexpr (StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    for (const auto &run : activeSharedTransitionRuns()) {
      if (run.driver != SharedTransitionDriver::TIME || !run.followsTarget || !hasLiveTarget(run)) {
        continue;
      }
      for (auto node = run.target; node; node = node->parent.lock()) {
        node->followedInSynchronousBatch = synchronousBatch_;
      }
    }
  }
}

bool LayoutAnimationsProxy::isFollowedBySharedTransition(const LightNode &node) const {
  return node.followedInSynchronousBatch == synchronousBatch_;
}

// A carrier shows the frames of its run. A run reads the committed slot of its own carrier, but not of another carrier.
bool LayoutAnimationsProxy::hasLiveTarget(const SharedTransitionRun &run) const {
  return isLightNodeMapped(run.target) && !run.target->isExiting() &&
      (!run.target->isCarrier() || run.target == run.carrier);
}

ShadowView LayoutAnimationsProxy::withGeometryOf(
    const ShadowView &view,
    const ShadowView &target,
    const PropsParserContext &propsParserContext) const {
  auto result = view;
  result.layoutMetrics = target.layoutMetrics;
#ifdef ANDROID
  auto rawProps = view.props->rawProps;
  rawProps["transform"] = target.props->rawProps.getDefault("transform", nullptr);
  rawProps["transformOrigin"] = target.props->rawProps.getDefault("transformOrigin", nullptr);
  rawProps["opacity"] = getViewProps(target).opacity;
  result.props = componentDescriptorRegistry_->at(view.componentHandle)
                     .cloneProps(propsParserContext, view.props, RawProps(std::move(rawProps)));
#else
  result.props = componentDescriptorRegistry_->at(view.componentHandle).cloneProps(propsParserContext, view.props, {});
  auto viewProps = std::const_pointer_cast<ViewProps>(std::static_pointer_cast<const ViewProps>(result.props));
  viewProps->transform = getViewProps(target).transform;
  viewProps->transformOrigin = getViewProps(target).transformOrigin;
  viewProps->opacity = getViewProps(target).opacity;
#endif
  return result;
}

void LayoutAnimationsProxy::overrideTransform(
    ShadowView &shadowView,
    const std::optional<Transform> &transform,
    const PropsParserContext &propsParserContext) const {
  ReanimatedSystraceSection s("overrideTransfrom");
  if (!transform) {
    return;
  }
  react_native_assert(isViewKind(shadowView) && "Only ViewKind views have ViewProps");
#ifdef ANDROID
  auto array = folly::dynamic::array(folly::dynamic::object("matrix", transform->operator folly::dynamic()));
  const folly::dynamic newTransformDynamic = folly::dynamic::object("transform", array);
  auto newRawProps = folly::dynamic::merge(shadowView.props->rawProps, newTransformDynamic);
  auto newProps = componentDescriptorRegistry_->at(shadowView.componentHandle)
                      .cloneProps(propsParserContext, shadowView.props, RawProps(newRawProps));
  auto viewProps = std::const_pointer_cast<ViewProps>(std::static_pointer_cast<const ViewProps>(newProps));
#else
  auto newProps =
      componentDescriptorRegistry_->at(shadowView.componentHandle).cloneProps(propsParserContext, shadowView.props, {});
  auto viewProps = std::const_pointer_cast<ViewProps>(std::static_pointer_cast<const ViewProps>(newProps));
  viewProps->transform = *transform;
#endif
  shadowView.props = newProps;
}

// The view that gave the config of a run can release its config or move to another shared tag.
std::optional<SharedTransitionConfig> LayoutAnimationsProxy::configOfSource(const SharedTransitionRun &run) const {
  const auto &source = run.configSource;
  if (!isLightNodeMapped(source) || findSharedTag(source->current) != run.sharedTag) {
    return std::nullopt;
  }
  return layoutAnimationsManager_->getSharedTransitionConfig(source->current.tag);
}

// The carrier draws the view the way its ancestors draw it.
void LayoutAnimationsProxy::applyAncestorEffects(
    ShadowView &shadowView,
    const Transition &transition,
    const BeforeOrAfter index,
    const PropsParserContext &propsParserContext) const {
  const int indexNum = static_cast<int>(index);
  overrideTransform(shadowView, transition.transform[indexNum], propsParserContext);
  if (const auto ancestorOpacity = transition.ancestorOpacity[indexNum]; ancestorOpacity != 1) {
    shadowView =
        cloneViewWithOpacity(shadowView, getViewProps(shadowView).opacity * ancestorOpacity, propsParserContext);
  }
}

// Returns whether the carrier moves inside a clip. A new run gets a clip when an end is clipped. A continuing run
// keeps its clip, which then stands for the clip of the source, or keeps having none and ignores the clipping that
// appears later. A nested carrier stays inside its ancestors, which draw it.
bool LayoutAnimationsProxy::prepareSharedTransition(
    CollectedTransition &collectedTransition,
    const SharedTransitionRun *continuingRun,
    const bool sourceDrawsWithinFrame,
    const PropsParserContext &propsParserContext) const {
  auto &transition = collectedTransition.transition;
  auto &clip = transition.clip;
  const auto &[source, target] = collectedTransition.nodes;
  const bool nested =
      continuingRun ? continuingRun->carrier->placement() == CarrierPlacement::NESTED : keepsNesting(source, target);
  if (nested) {
    transition.ancestorOpacity[BEFORE] = transition.ancestorOpacity[AFTER] = 1;
  }
  if (continuingRun && continuingRun->clip) {
    clip[BEFORE] = carrierClipOnScreen(*continuingRun);
  }
  fitClipOfUnclippedSide(
      collectedTransition,
      continuingRun ? continuingRun->sourceDrawsWithinFrame : sourceDrawsWithinFrame,
      continuingRun ? continuingRun->carrier : collectedTransition.nodes[BEFORE]);
  const auto &window = windowFrame();
  const bool clipped = continuingRun ? continuingRun->clip.has_value()
                                     : !nested && (clip[BEFORE].frame != window || clip[AFTER].frame != window);
  if (!clipped) {
    clip[BEFORE] = clip[AFTER] = {.frame = window};
  }
  auto &[before, after] = transition.snapshot;
  applyAncestorEffects(before, transition, BEFORE, propsParserContext);
  applyAncestorEffects(after, transition, AFTER, propsParserContext);
  return clipped;
}

// A side that its ancestors do not clip ends on the frame of its view, so the clip morphs with the view. The
// clip stays the window when neither side is clipped, or when the carrier can draw outside the frame of the view
// at either end, because what it draws there stays during the transition. The children of the carrier can change
// during the run.
void LayoutAnimationsProxy::fitClipOfUnclippedSide(
    CollectedTransition &collectedTransition,
    const bool sourceDrawsWithinFrame,
    const std::shared_ptr<LightNode> &carrier) const {
  auto &transition = collectedTransition.transition;
  const bool childrenStayWithinFrame =
      carrier->children.empty() || getViewProps(carrier->current).getClipsContentToBounds();
  if (!sourceDrawsWithinFrame || !childrenStayWithinFrame ||
      !drawsWithinFrame(transition.snapshot[AFTER], transition.transform[AFTER])) {
    return;
  }
  const auto &window = windowFrame();
  for (const int index : {BEFORE, AFTER}) {
    const int other = 1 - index;
    if (transition.clip[index].frame != window || transition.clip[other].frame == window) {
      continue;
    }
    const auto &frame = transition.snapshot[index].layoutMetrics.frame;
    transition.clip[index] = {.frame = react::Rect::intersect(frame, window)};
  }
}

// Apart from its children, only the transforms and the decorations of a view reach outside its frame. The transforms
// of the ancestors can compose to the identity, for example on a screen.
bool LayoutAnimationsProxy::drawsWithinFrame(const ShadowView &view, const std::optional<Transform> &ancestorTransform)
    const {
  const auto &props = getViewProps(view);
  const auto &size = view.layoutMetrics.frame.size;
#ifdef ANDROID
  if (props.elevation != 0) {
    return false;
  }
#endif
  return (!ancestorTransform || ancestorTransform->matrix == Transform::Identity().matrix) &&
      props.transform.operations.empty() && size.width > 0 && size.height > 0 && props.boxShadow.empty() &&
      props.shadowOpacity == 0 && props.outlineWidth == 0;
}

const react::Rect &LayoutAnimationsProxy::windowFrame() const {
  return lightNodes_.at(surfaceId_)->current.layoutMetrics.frame;
}

// The window stands for the clip of a run without one.
AncestorClip LayoutAnimationsProxy::carrierClipOnScreen(const SharedTransitionRun &run) const {
  if (!run.clip) {
    return {.frame = windowFrame()};
  }
  const auto &view = run.clip->view;
  return {
      .frame = view.layoutMetrics.frame,
      .borderRadius = getViewProps(view).borderRadii.all.value_or(ValueUnit(0, UnitType::Point)).value,
  };
}

CarrierClip LayoutAnimationsProxy::createCarrierClip(
    const AncestorClip &clip,
    const ShadowView &source,
    const PropsParserContext &propsParserContext) const {
  const auto &descriptor = componentDescriptorRegistry_->at("View");
  ShadowView view;
  view.componentName = descriptor.getComponentName();
  view.componentHandle = descriptor.getComponentHandle();
  view.surfaceId = surfaceId_;
  view.traits = descriptor.getTraits();
  // iOS mounts a view only with a view event emitter.
  view.eventEmitter = source.eventEmitter;
  view.layoutMetrics.pointScaleFactor = source.layoutMetrics.pointScaleFactor;
  auto content = view;
  {
    auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
    view.tag = sharedTransitionManager_->nextClipTag_;
    content.tag = view.tag + 2;
    sharedTransitionManager_->nextClipTag_ -= 10;
  }
  content.layoutMetrics.frame.size = windowFrame().size;
  content.props =
      descriptor.cloneProps(propsParserContext, nullptr, RawProps(folly::dynamic::object("pointerEvents", "box-none")));
  return clipAt({.view = view, .content = content}, clip, propsParserContext);
}

// The content sits at the origin of the host, so the frames of the carrier do not depend on the clip.
CarrierClip LayoutAnimationsProxy::clipAt(
    const CarrierClip &carrierClip,
    const AncestorClip &clip,
    const PropsParserContext &propsParserContext) const {
  auto moved = carrierClip;
  moved.view.layoutMetrics.frame = clip.frame;
  moved.content.layoutMetrics.frame.origin = -clip.frame.origin;
  if (!moved.view.props ||
      getViewProps(moved.view).borderRadii.all.value_or(ValueUnit(0, UnitType::Point)).value != clip.borderRadius) {
    moved.view.props = componentDescriptorRegistry_->at("View").cloneProps(
        propsParserContext,
        nullptr,
        RawProps(folly::dynamic::object("overflow", "hidden")("pointerEvents", "box-none")(
            "borderRadius", clip.borderRadius)));
  }
  return moved;
}

// The clip moves from where it is on screen. A run without a clip has no clip range.
std::optional<AncestorClipRange> LayoutAnimationsProxy::moveClipTo(SharedTransitionRun &run, const AncestorClip &clip)
    const {
  if (!run.clip) {
    return std::nullopt;
  }
  run.clip->range = {.from = carrierClipOnScreen(run), .to = clip};
  return run.clip->range;
}

AncestorClip LayoutAnimationsProxy::interpolateClip(const AncestorClipRange &range, const double progress) const {
  const auto &[from, to] = range;
  const auto interpolate = [progress](const Float start, const Float end) {
    return static_cast<Float>(start + progress * (end - start));
  };
  return {
      .frame =
          {.origin =
               {interpolate(from.frame.origin.x, to.frame.origin.x),
                interpolate(from.frame.origin.y, to.frame.origin.y)},
           .size =
               {std::max<Float>(interpolate(from.frame.size.width, to.frame.size.width), 0),
                std::max<Float>(interpolate(from.frame.size.height, to.frame.size.height), 0)}},
      .borderRadius = std::max<Float>(interpolate(from.borderRadius, to.borderRadius), 0),
  };
}

// A built-in transition moves the clip with the geometry of the carrier, so the clip follows a target that moves.
void LayoutAnimationsProxy::updateCarrierClip(
    const Tag carrierTag,
    const LayoutAnimation &animation,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  const auto nodeIt = lightNodes_.find(carrierTag);
  auto *run = nodeIt != lightNodes_.end() && nodeIt->second->placement() == CarrierPlacement::AT_ROOT
      ? runOfCarrier(nodeIt->second)
      : nullptr;
  if (!run || !run->clip || hasPendingLayoutAnimation(carrierTag)) {
    return;
  }
  const auto clip = animation.geometryProgress
      ? interpolateClip(run->clip->range, *animation.geometryProgress)
      : withAnimatedClip(interpolateClip(run->clip->range, animation.clipProgress.value_or(0)), animation);
  if (carrierClipOnScreen(*run) == clip) {
    return;
  }
  auto &mounted = *run->clip;
  auto moved = clipAt(mounted, clip, propsParserContext);
  mutations.push_back(createPropsUpdate(mounted.view, moved.view, carrierHostTag(nodeIt->second), propsParserContext));
  mutations.push_back(ShadowViewMutation::UpdateMutation(mounted.content, moved.content, mounted.view.tag));
  mounted = std::move(moved);
}

// A spring can overshoot below zero.
AncestorClip LayoutAnimationsProxy::withAnimatedClip(AncestorClip clip, const LayoutAnimation &animation) {
  const auto &animated = animation.animatedClip;
  auto &[origin, size] = clip.frame;
  origin.x = animated.originX ? *animated.originX + animation.pathOffset.x : origin.x;
  origin.y = animated.originY ? *animated.originY + animation.pathOffset.y : origin.y;
  size.width = animated.width ? std::max<Float>(*animated.width, 0) : size.width;
  size.height = animated.height ? std::max<Float>(*animated.height, 0) : size.height;
  clip.borderRadius = animated.borderRadius ? std::max<Float>(*animated.borderRadius, 0) : clip.borderRadius;
  return clip;
}

// A continuing run keeps the view that already moves. The run that it replaces returns its carrier first.
SharedTransitionRun *LayoutAnimationsProxy::continueSharedTransitionRun(
    const SharedTag &sharedTag,
    const std::array<std::shared_ptr<LightNode>, 2> &nodes,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  auto *run = activeSharedTransitionRun(sharedTag);
  if (run) {
    finishCallback(*run, false);
    const auto &oldTarget = run->target;
    if (oldTarget != nodes[BEFORE] && oldTarget != nodes[AFTER]) {
      transaction.restoreRequests.push_back({sharedTag, oldTarget});
    }
    const auto tag = run->carrier->current.tag;
    const auto phase = layoutAnimationPhase(tag);
    const bool carrierChangedTag =
        run->carrier->presence() != ReactPresence::REMOVED && findSharedTag(run->carrier->current) != sharedTag;
    const bool waitsToLand = phase == LayoutAnimationPhase::ENDED &&
        (run->carrier->presence() == ReactPresence::REMOVED || landsWithOtherRuns(*run) ||
         run->targetMovedByContainer || isDescendantOfAny(run->target, viewsHiddenByContinuingRuns()));
    // A carrier stays in its layout root, so the run of another layout root needs a new carrier.
    const bool carrierInOtherLayoutRoot = layoutRootOf(run->carrier) != layoutRootOf(nodes[AFTER]);
    if ((!isQueuedOrRunning(phase) && !waitsToLand && !hasUnqueuedCarrierFrame(tag)) || carrierChangedTag ||
        carrierInOtherLayoutRoot) {
      react_native_assert(phase != LayoutAnimationPhase::NONE && "Shared carrier has no animation");
      if (hasUnqueuedCarrierFrame(tag)) {
        retireSharedTransition(*run);
      } else {
        finishNestedSharedTransitions(run->carrier, transaction, propsParserContext, false);
        if (run->lifecycle == SharedTransitionLifecycle::ACTIVE) {
          attachCarrier(*run, transaction.filteredMutations, propsParserContext);
        }
        run->lifecycle = SharedTransitionLifecycle::FINISHED;
      }
      run = nullptr;
    }
  }
  return run;
}

// A new run moves its source, inside a new clip when clip is given.
SharedTransitionRun &LayoutAnimationsProxy::startSharedTransitionRun(
    const ShadowView &before,
    const AncestorClip *clip,
    const bool sourceDrawsWithinFrame,
    const SharedTag &sharedTag,
    const std::array<std::shared_ptr<LightNode>, 2> &nodes,
    const std::shared_ptr<Serializable> &config,
    const SharedTransitionDriver driver,
    const std::optional<SharedTransitionContentAnimation> &contentAnimation,
    std::shared_ptr<Serializable> callback,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  auto *run = activeSharedTransitionRun(sharedTag);
  if (!run) {
    const auto &carrier = nodes[BEFORE];
    // A view carries one run. Its shared tag can change while it carries the run of the old tag.
    // On Android, a frame of the old run can still be outside the mount queue here.
    if (auto *carried = carrier->isCarrier() ? runOfCarrier(carrier) : nullptr) {
      finishSharedTransition(*carried, transaction, propsParserContext);
    }
    react_native_assert(!carrier->isCarrier() && "A view carries one run");
    react_native_assert(!activeSharedTransitionRun(sharedTag) && "Shared tag already has an active run");
    run = &sharedTransitionRuns_
               .insert_or_assign(
                   carrier->current.tag,
                   SharedTransitionRun{
                       .sharedTag = sharedTag, .carrier = carrier, .sourceDrawsWithinFrame = sourceDrawsWithinFrame})
               .first->second;
    if (clip) {
      run->clip = createCarrierClip(*clip, before, propsParserContext);
    }
    if (contentAnimation) {
      run->contentExit = ContentExit{.buildTables = contentAnimation->buildExitTables, .range = {0, 0}};
    }
    const bool nested = keepsNesting(carrier, nodes[AFTER]);
    detachCarrier(
        *run,
        carrierViewWithStyleOf(nested ? inParentSpace(before, carrier) : before, carrier, propsParserContext),
        nested,
        transaction,
        propsParserContext);
  }
#ifdef __APPLE__
  transaction.startedSources.push_back(nodes[BEFORE]);
#endif
  run->source = nodes[BEFORE];
  run->target = nodes[AFTER];
  run->targetLayout = targetLayoutOf(nodes[AFTER]);
  run->config = config;
  run->configSource = nodes[BEFORE];
  run->configFollowsTarget = false;
  run->followsTarget = false;
  run->callback = std::move(callback);
  run->contentEntering = contentAnimation ? contentAnimation->entering : nullptr;
  run->driver = driver;
  run->targetOffWindow = false;
  if (run->carrier->placement() == CarrierPlacement::NESTED && !keepsNesting(run->carrier, run->target)) {
    moveNestedCarrierToRoot(*run, transaction.filteredMutations, propsParserContext);
  }
  return *run;
}

// The view at one end of the animation of the carrier. The carrier keeps its own state and event
// emitter, so that an image keeps its image request and events go to the component that owns the
// view. The props of another component type are not valid for the view of the carrier, so then
// only the frame comes from the other view.
ShadowView LayoutAnimationsProxy::asCarrierView(
    const ShadowView &view,
    const std::shared_ptr<LightNode> &carrier,
    const PropsParserContext &propsParserContext) const {
  react_native_assert(
      view.componentHandle == carrier->current.componentHandle &&
      "Shared element transitions require matching native view types");
  if (view.componentHandle != carrier->current.componentHandle) {
    return ownCarrierView(view, carrier, propsParserContext);
  }
  resolveLightNodeProps(carrier);
  auto carrierView = carrier->current;
  carrierView.layoutMetrics = view.layoutMetrics;
  carrierView.props = view.props;
  return carrierView;
}

bool LayoutAnimationsProxy::targetEndChanged(
    const SharedTransitionRun &run,
    const ShadowView &carrierTarget,
    const bool layoutKept) const {
  const auto &animation = carrierAnimation(run);
  const auto &previousTarget = animation.finalView;
  const bool followsGeometry = animation.geometryProgress.has_value();
  if (!layoutKept && previousTarget.layoutMetrics != carrierTarget.layoutMetrics &&
      !(followsGeometry && completedAnimations_.contains(run.carrier->current.tag))) {
    return true;
  }
  return SharedTransitionValuesFactory::hasAnimatedChanges(
             getViewProps(previousTarget), getViewProps(carrierTarget), !followsGeometry) &&
      waitsForCoveringRun(run, viewsHiddenByContinuingRuns());
}

// The carrier shows its own props, so that its content, for example a video player or an image
// source, does not change during the run. Only the frame, the opacity and the animated values come
// from the other view.
ShadowView LayoutAnimationsProxy::ownCarrierView(
    const ShadowView &view,
    const std::shared_ptr<LightNode> &carrier,
    const PropsParserContext &propsParserContext) const {
  resolveLightNodeProps(carrier);
  auto carrierView = carrier->current;
  carrierView.layoutMetrics = view.layoutMetrics;
#ifdef ANDROID
  auto rawProps = carrierView.props->rawProps;
  rawProps["transform"] = view.props->rawProps.getDefault("transform", nullptr);
  rawProps["opacity"] = getViewProps(view).opacity;
  carrierView.props = componentDescriptorRegistry_->at(carrierView.componentHandle)
                          .cloneProps(propsParserContext, carrierView.props, RawProps(std::move(rawProps)));
#else
  overrideTransform(carrierView, getViewProps(view).transform, propsParserContext);
  carrierView = cloneViewWithOpacity(carrierView, getViewProps(view).opacity, propsParserContext);
#endif
  return carrierView;
}

ShadowView LayoutAnimationsProxy::carrierViewWithStyleOf(
    const ShadowView &source,
    const std::shared_ptr<LightNode> &carrier,
    const PropsParserContext &propsParserContext) const {
  return withStyleOf(ownCarrierView(source, carrier, propsParserContext), source, propsParserContext);
}

Props::Shared LayoutAnimationsProxy::carrierFrameProps(
    const SharedTransitionRun &run,
    const ShadowView &target,
    const ShadowView &legStart,
    const PropsParserContext &propsParserContext) const {
  return withStyleOf(ownCarrierView(target, run.carrier, propsParserContext), legStart, propsParserContext).props;
}

ShadowView LayoutAnimationsProxy::withStyleOf(
    const ShadowView &view,
    const ShadowView &source,
    const PropsParserContext &propsParserContext) const {
  return withChangedStyleOf(view, source, view, propsParserContext);
}

ShadowView LayoutAnimationsProxy::withChangedStyleOf(
    ShadowView view,
    const ShadowView &source,
    const ShadowView &reference,
    const PropsParserContext &propsParserContext) const {
  if (source.componentHandle != view.componentHandle) {
    return view;
  }
#ifdef ANDROID
  const auto &sourceRawProps = source.props->rawProps;
  const auto &referenceRawProps = reference.props->rawProps;
  auto rawProps = view.props->rawProps;
  for (const auto *name : kAnimatedStyleProps) {
    const auto value = sourceRawProps.getDefault(name, nullptr);
    if (value != referenceRawProps.getDefault(name, nullptr)) {
      rawProps[name] = value;
    }
  }
  view.props = componentDescriptorRegistry_->at(view.componentHandle)
                   .cloneProps(propsParserContext, view.props, RawProps(std::move(rawProps)));
#else
  auto props = componentDescriptorRegistry_->at(view.componentHandle).cloneProps(propsParserContext, view.props, {});
  auto &viewProps = *std::const_pointer_cast<ViewProps>(std::static_pointer_cast<const ViewProps>(props));
  const auto &sourceProps = getViewProps(source);
  const auto &referenceProps = getViewProps(reference);
  const auto copy = [&](const auto field) {
    if (sourceProps.*field != referenceProps.*field) {
      viewProps.*field = sourceProps.*field;
    }
  };
  copy(&ViewProps::backgroundColor);
  copy(&ViewProps::transformOrigin);
  copy(&ViewProps::boxShadow);
  copy(&ViewProps::shadowColor);
  copy(&ViewProps::shadowOffset);
  copy(&ViewProps::shadowOpacity);
  copy(&ViewProps::shadowRadius);
  copy(&ViewProps::borderRadii);
  copy(&ViewProps::borderColors);
  for (const auto edge :
       {facebook::yoga::Edge::Left,
        facebook::yoga::Edge::Top,
        facebook::yoga::Edge::Right,
        facebook::yoga::Edge::Bottom,
        facebook::yoga::Edge::All}) {
    if (sourceProps.yogaStyle.border(edge) != referenceProps.yogaStyle.border(edge)) {
      viewProps.yogaStyle.setBorder(edge, sourceProps.yogaStyle.border(edge));
    }
  }
  view.props = props;
#endif
  return view;
}

void LayoutAnimationsProxy::detachCarrier(
    SharedTransitionRun &run,
    const ShadowView &startView,
    const bool nested,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  const auto &node = run.carrier;
  const auto tag = node->current.tag;
  const auto parent = node->parent.lock();
  react_native_assert(parent && "Parent node is nullptr");
  const auto mounted = mountedView(node);
  cancelLayoutAnimation(tag);
  const bool beforeScreenSnapshot = canDetachBeforeScreenSnapshot(node, transaction);
  ShadowViewMutationList mutations;
  if (nested) {
    carrierPlacements_.nest(node);
  } else {
#ifdef ANDROID
    // React Native Screens holds what is left in a removed screen when it mounts the Remove, which is after the
    // release.
    react_native_assert(
        !isInRemovedScreen(node, transaction.filteredMutations) &&
        "A carrier must move to the root before its screen is removed");
#endif
    mutations.push_back(
        ShadowViewMutation::RemoveMutation(parent->current.tag, mounted, parent->hostIndex(parent->positionOf(node))));
    carrierPlacements_.detach(node, layoutRootOf(node));
  }
  // The run owns the frames of its carrier, so an animation that this transaction queued or that
  // waits for a landing for the same view does not start.
  const auto isCarrier = [&node](const auto &animation) {
    return animation.node == node;
  };
  std::erase_if(transaction.layout, isCarrier);
  std::erase_if(transaction.entering, isCarrier);
  std::erase_if(heldEnterings_, isCarrier);

  forgetHiddenView(tag);
  // Android writes only the raw props of an Update, so the opacity must be in them to show
  // a carrier that was hidden.
  run.carrierStartView = cloneViewWithOpacity(startView, getViewProps(startView).opacity, propsParserContext);
#ifdef ANDROID
  run.carrierStartView = resetPropsMissingFrom(run.carrierStartView, mounted, propsParserContext);
#endif
  if (nested) {
    mutations.push_back(ShadowViewMutation::UpdateMutation(mounted, run.carrierStartView, parent->current.tag));
  } else {
    ensureCarrierLayer(carrierPlacements_.hostOf(node), mutations, propsParserContext);
    insertCarrierIntoHost(run, run.carrierStartView, mutations);
    mutations.push_back(ShadowViewMutation::UpdateMutation(mounted, run.carrierStartView, carrierParentTag(node)));
  }

  auto &filteredMutations = transaction.filteredMutations;
  if (!beforeScreenSnapshot) {
    filteredMutations.insert(filteredMutations.end(), mutations.begin(), mutations.end());
    return;
  }
  const auto position = filteredMutations.begin() + static_cast<std::ptrdiff_t>(*transaction.screenSnapshotRemoval);
  filteredMutations.insert(position, mutations.begin(), mutations.end());
  *transaction.screenSnapshotRemoval += mutations.size();
}

// React Native Screens snapshots a removed screen after pending updates, which shows the mounted
// part of the transaction on screen. A carrier that is detached after that Remove is not at the
// root in that frame. The detach can go before the Remove when no later mutation depends on the
// place of the carrier.
bool LayoutAnimationsProxy::canDetachBeforeScreenSnapshot(
    const std::shared_ptr<LightNode> &node,
    const TransactionMeta &transaction) const {
  if (!transaction.screenSnapshotRemoval) {
    return false;
  }
  const auto tag = node->current.tag;
  const auto parentTag = node->parent.lock()->current.tag;
  const auto &mutations = transaction.filteredMutations;
  const auto first = mutations.begin() + static_cast<std::ptrdiff_t>(*transaction.screenSnapshotRemoval);
  return std::none_of(first, mutations.end(), [&](const ShadowViewMutation &mutation) {
    const bool isRemoval = mutation.type == ShadowViewMutation::Remove || mutation.type == ShadowViewMutation::Delete;
    const bool changesChildren =
        mutation.type == ShadowViewMutation::Remove || mutation.type == ShadowViewMutation::Insert;
    const auto mutatedTag = (isRemoval ? mutation.oldChildShadowView : mutation.newChildShadowView).tag;
    return mutatedTag == tag ||
        (changesChildren && (mutation.parentTag == parentTag || mutation.parentTag == surfaceId_));
  });
}

void LayoutAnimationsProxy::attachCarrier(
    SharedTransitionRun &run,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  const auto node = run.carrier;
  if (node->presence() == ReactPresence::REMOVED) {
    endAnimationsRecursively(node, mutations, mutations);
    return;
  }
  const auto tag = node->current.tag;
  const auto mounted = carrierViewOnScreen(run);
  const auto parent = node->parent.lock();
  react_native_assert(parent && "Parent node is nullptr");
  const bool detached = node->placement() == CarrierPlacement::AT_ROOT;
  if (detached) {
    removeCarrierFromHost(run, mounted, mutations, mutations);
  }
  carrierPlacements_.attach(node);
  cancelLayoutAnimation(tag);

  resolveLightNodeProps(node);
  // React's Remove marks a carrier as exiting before its subtree removal runs, so a carrier can return
  // to its parent while it exits. Then it keeps its opacity and does not go back into its shared element.
  auto homeView = node->isExiting() ? node->current : cloneViewWithoutOpacity(node->current, propsParserContext);
#ifdef ANDROID
  homeView = resetPropsMissingFrom(homeView, mounted, propsParserContext);
#endif
  const auto parentTag = parent->current.tag;
  if (detached) {
    mutations.push_back(
        ShadowViewMutation::InsertMutation(parentTag, homeView, parent->hostIndex(parent->positionOf(node))));
  }
  mutations.push_back(createPropsUpdate(mounted, homeView, parentTag, propsParserContext));
  if (!node->isExiting()) {
    hideInSharedElement(run.sharedTag, node);
  }
  if (run.contentExit) {
    restoreContentChildren(*run.contentExit, {}, hiddenViewTags(), mutations, propsParserContext);
  }
}

// The carriers at the root keep their draw order.
std::vector<SharedTransitionRun *> LayoutAnimationsProxy::runsEndedBy(const std::shared_ptr<LightNode> &node) const {
  std::vector<SharedTransitionRun *> runs;
  for (const auto &carrier : carrierPlacements_.atRoot()) {
    auto *run = sharedTransitionRun(carrier->current.tag, SharedTransitionLifecycle::ACTIVE);
    const bool removedOrInSubtree = carrier->presence() == ReactPresence::REMOVED || isInSubtree(carrier, node);
    if (run && removedOrInSubtree && isInSubtree(run->target, node)) {
      runs.push_back(run);
    }
  }
  for (auto &run : activeSharedTransitionRuns()) {
    if (run.carrier->placement() == CarrierPlacement::NESTED &&
        std::ranges::any_of(
            runs, [this, &run](const SharedTransitionRun *root) { return isCarriedBy(run.carrier, root->carrier); })) {
      runs.push_back(&run);
    }
  }
  return runs;
}

void LayoutAnimationsProxy::stopSharedTransitions(
    const std::vector<SharedTransitionRun *> &runs,
    const std::shared_ptr<LightNode> &node,
    TransactionMeta &transaction) const {
  const PropsParserContext propsParserContext{surfaceId_, *contextContainer_};
  for (auto *run : runs) {
    const auto modalContent = modalContentOfRun(*run, node);
    if (!modalContent) {
      continue;
    }
    finishCallback(*run, false);
    restoreEndsOf(*run, transaction);
    moveCarrierIntoModal(*run, modalContent, transaction.filteredMutations, propsParserContext);
    run->lifecycle = SharedTransitionLifecycle::STOPPED;
  }
}

// A nested carrier moves with the carrier that holds it.
void LayoutAnimationsProxy::moveCarrierIntoModal(
    SharedTransitionRun &run,
    const std::shared_ptr<LightNode> &modalContent,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  const auto &node = run.carrier;
  if (node->placement() == CarrierPlacement::AT_ROOT) {
    const auto mounted = carrierViewOnScreen(run);
    const auto &movedView = run.clip ? run.clip->view : mounted;
    mutations.push_back(ShadowViewMutation::RemoveMutation(carrierHostTag(node), movedView, carrierHostIndex(node)));
    const auto modal = modalContent->parent.lock();
    carrierPlacements_.rehost(node, modal);
    ensureCarrierLayer(modal, mutations, propsParserContext);
    const auto offset = nativeOriginOnScreen(modalContent) - modalContent->current.layoutMetrics.frame.origin;
    const auto host = carrierHostTag(node);
    auto view = mounted;
    view.layoutMetrics.frame.origin -= offset;
    if (run.clip) {
      auto clip = carrierClipOnScreen(run);
      clip.frame.origin -= offset;
      auto moved = clipAt(*run.clip, clip, propsParserContext);
      mutations.push_back(ShadowViewMutation::InsertMutation(host, moved.view, carrierHostIndex(node)));
      mutations.push_back(createPropsUpdate(run.clip->view, moved.view, host, propsParserContext));
      mutations.push_back(ShadowViewMutation::UpdateMutation(run.clip->content, moved.content, moved.view.tag));
      run.clip = std::move(moved);
    } else {
      mutations.push_back(ShadowViewMutation::InsertMutation(host, view, carrierHostIndex(node)));
    }
    mutations.push_back(createPropsUpdate(mounted, view, carrierParentTag(node), propsParserContext));
    run.carrierStartView = view;
  }
  cancelLayoutAnimation(node->current.tag);
}

// UIKit can show a view outside its React parent, for example in a presented modal.
react::Point LayoutAnimationsProxy::nativeOriginOnScreen(const std::shared_ptr<LightNode> &node) const {
  auto ancestors = collectAncestors(node, true);
  auto positions = getAbsolutePositionsForRootPathView(node, true);
  placeNatively(ancestors, positions, false);
  return positions[0];
}

// A style prop that React changes replaces the same prop in the frame base, and the frames keep the values that they
// animate.
void LayoutAnimationsProxy::showCarrierReactProps(
    SharedTransitionRun &run,
    const Props::Shared &previousProps,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  const auto &carrier = run.carrier;
  resolveLightNodeProps(carrier);
  const auto previousView = withProps(carrier->current, previousProps);
  const auto withReactProps = [&](const ShadowView &base) {
    return withChangedStyleOf(
        carrierViewWithStyleOf(base, carrier, propsParserContext), carrier->current, previousView, propsParserContext);
  };
  const auto tag = carrier->current.tag;
  for (const auto [before, frameProps] : queuedCarrierStarts(tag)) {
    *frameProps = withReactProps(withProps(carrier->current, *frameProps)).props;
    before->props = withReactProps(*before).props;
  }
  LayoutAnimation *animation = nullptr;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    animation = &it->second;
  } else if (const auto it = completedAnimations_.find(tag); it != completedAnimations_.end()) {
    animation = &it->second.animation;
  }
  if (!animation) {
    const auto mounted = run.carrierStartView;
    run.carrierStartView = withReactProps(mounted);
    mutations.push_back(
        createPropsUpdate(mounted, run.carrierStartView, carrierParentTag(carrier), propsParserContext));
    return;
  }
  const auto previousBase = animation->framePropsBase();
  animation->frameProps = withReactProps(withProps(animation->finalView, previousBase)).props;
  const auto mounted = currentViewOf(*animation);
  animation->currentView = withFrameBase(mounted, previousBase, animation->frameProps, propsParserContext);
  mutations.push_back(createPropsUpdate(mounted, animation->currentView, animation->parentTag, propsParserContext));
  const auto pending = updateMap_.find(tag);
#ifdef ANDROID
  animation->sentFrame.reset();
  if (pending != updateMap_.end()) {
    auto &frame = pending->second;
    frame.base =
        withFrameBase(withProps(mounted, frame.base), previousBase, animation->frameProps, propsParserContext).props;
  }
#else
  if (pending != updateMap_.end() && pending->second.newProps) {
    auto &frame = pending->second;
    frame.newProps =
        withFrameBase(withProps(mounted, frame.newProps), previousBase, animation->frameProps, propsParserContext)
            .props;
  }
#endif
}

// A value that differs from the base comes from a frame.
ShadowView LayoutAnimationsProxy::withFrameBase(
    const ShadowView &frame,
    const Props::Shared &previousBase,
    const Props::Shared &base,
    const PropsParserContext &propsParserContext) const {
  return withChangedStyleOf(
      withGeometryOf(withProps(frame, base), frame, propsParserContext),
      frame,
      withProps(frame, previousBase),
      propsParserContext);
}

void LayoutAnimationsProxy::retainRemovedCarriers(const std::shared_ptr<LightNode> &node, TransactionMeta &transaction)
    const {
  if (transaction.surfaceDropped) {
    return;
  }
  std::vector<std::shared_ptr<LightNode>> carriers;
  for (const auto &carrier : carrierPlacements_.atRoot()) {
    if (carrier->presence() != ReactPresence::REMOVED && isInSubtree(carrier, node) &&
        !isInSubtree(carrierPlacements_.hostOf(carrier), node)) {
      carriers.push_back(carrier);
    }
  }
  for (const auto &carrier : carriers) {
    carrierPlacements_.retain(carrier);
  }
  for (const auto &carrier : carriers) {
    retainCarrierContent(carrier);
  }
}

// A carrier stays in the layout root that mounts it, so it ends before React removes that layout root. The carrier
// layer of the layout root goes after it.
void LayoutAnimationsProxy::removeCarriersHostedIn(const std::shared_ptr<LightNode> &node, TransactionMeta &transaction)
    const {
  const auto carriers = carrierPlacements_.atRoot();
  for (const auto &carrier : carriers) {
    const bool reactRemoves = carrier->presence() == ReactPresence::REMOVED || isInSubtree(carrier, node);
    if (carrier->placement() == CarrierPlacement::AT_ROOT && reactRemoves &&
        isInSubtree(carrierPlacements_.hostOf(carrier), node)) {
#ifdef ANDROID
      if (!transaction.surfaceDropped && hasUnqueuedCarrierFrame(carrier->current.tag)) {
        removeCarrierBeforeQueuedFrames(carrier, transaction.filteredMutations);
        continue;
      }
#endif
      endAnimationsRecursively(carrier, transaction.filteredMutations, transaction.filteredMutations);
    }
  }
  removeCarrierLayersIn(node, transaction.filteredMutations);
}

void LayoutAnimationsProxy::retainCarrierContent(const std::shared_ptr<LightNode> &node) const {
  if (!node->isExiting() || node->state == ExitingState::DECISION_PENDING) {
    node->setExitingState(ExitingState::WAITING);
  }
  layoutAnimationsManager_->clearLayoutAnimationConfig(node->current.tag);
  for (const auto &child : node->children) {
    retainCarrierContent(child);
  }
}

bool LayoutAnimationsProxy::isRetainedContent(const std::shared_ptr<LightNode> &node) const {
  return !carrierPlacements_.atRoot().empty() && isInRetainedCarrier(node);
}

bool LayoutAnimationsProxy::defersSubtreeRemoval(const std::shared_ptr<LightNode> &node) const {
  if (std::ranges::any_of(
          carrierPlacements_.atRoot(), [&node](const auto &carrier) { return isInSubtree(carrier, node); })) {
    return true;
  }
  // A tagged view of the top screen can become the source of a run in this pull.
  if (!topScreen_) {
    return false;
  }
  auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
  std::vector<std::shared_ptr<LightNode>> pending{node};
  while (!pending.empty()) {
    const auto next = std::move(pending.back());
    pending.pop_back();
    if (next->isExiting() && next->state != ExitingState::DECISION_PENDING) {
      continue;
    }
    if (isViewKind(next->current) && sharedTransitionManager_->tagToName_.contains(next->current.tag) &&
        isInSubtree(next, topScreen_)) {
      return true;
    }
    pending.insert(pending.end(), next->children.begin(), next->children.end());
  }
  return false;
}

std::shared_ptr<LightNode> LayoutAnimationsProxy::detachedCarrierOf(const std::shared_ptr<LightNode> &start) const {
  if (carrierPlacements_.atRoot().empty()) {
    return {};
  }
  auto node = start;
  while (node && node->placement() != CarrierPlacement::AT_ROOT) {
    node = node->parent.lock();
  }
  return node;
}

std::shared_ptr<LightNode> LayoutAnimationsProxy::carrierAncestorOf(const std::shared_ptr<LightNode> &node) const {
  auto ancestor = node->parent.lock();
  while (ancestor && !ancestor->isCarrier()) {
    ancestor = ancestor->parent.lock();
  }
  return ancestor;
}

// A detached carrier moves on its own, so the carriers below it are not carried by the carriers above it.
bool LayoutAnimationsProxy::isCarriedBy(
    const std::shared_ptr<LightNode> &carrier,
    const std::shared_ptr<LightNode> &ancestor) const {
  for (auto node = carrierAncestorOf(carrier); node;
       node = node->placement() == CarrierPlacement::AT_ROOT ? nullptr : carrierAncestorOf(node)) {
    if (node == ancestor) {
      return true;
    }
  }
  return false;
}

// A carrier moves with the moving carrier above it while the target of that carrier holds its target.
bool LayoutAnimationsProxy::keepsNesting(
    const std::shared_ptr<LightNode> &carrier,
    const std::shared_ptr<LightNode> &target) const {
  const auto ancestor = carrierAncestorOf(carrier);
  const auto *carried = ancestor ? runOfCarrier(ancestor) : nullptr;
  return carried && isInSubtree(target, carried->target);
}

// The carrier keeps its frame on screen, and its animation continues in the space of the root to its target there.
// A gesture interpolates between the ends of the run, so the start follows the parent to where it was at the start.
void LayoutAnimationsProxy::moveNestedCarrierToRoot(
    SharedTransitionRun &run,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  const auto &node = run.carrier;
  const auto tag = node->current.tag;
  const auto parent = node->parent.lock();
  const auto offset = originOnScreen(parent);
  const auto startOffset = run.driver == SharedTransitionDriver::GESTURE ? offset - carriedDistance(node) : offset;
  const auto mounted = carrierViewOnScreen(run);
  mutations.push_back(
      ShadowViewMutation::RemoveMutation(parent->current.tag, mounted, parent->hostIndex(parent->positionOf(node))));
  carrierPlacements_.detach(node, layoutRootOf(node));
  ensureCarrierLayer(carrierPlacements_.hostOf(node), mutations, propsParserContext);
  run.carrierStartView.layoutMetrics.frame.origin += startOffset;
  auto view = mounted;
  view.layoutMetrics.frame.origin += offset;
  const auto target = asCarrierView(targetOnScreen(run, propsParserContext), node, propsParserContext);
  view = reparentLayoutAnimation(tag, carrierHostTag(node), target, offset).value_or(view);
  if (const auto animationIt = layoutAnimations_.find(tag); animationIt != layoutAnimations_.end()) {
    animationIt->second.startView.layoutMetrics.frame.origin += startOffset - offset;
  }
  takeTargetScroll(run);
  mutations.push_back(ShadowViewMutation::InsertMutation(carrierHostTag(node), view, carrierHostIndex(node)));
}

// How far the carriers that move a nested carrier moved it since their runs started.
react::Point LayoutAnimationsProxy::carriedDistance(const std::shared_ptr<LightNode> &carrier) const {
  react::Point distance{};
  for (auto node = carrierAncestorOf(carrier); node;
       node = node->placement() == CarrierPlacement::AT_ROOT ? nullptr : carrierAncestorOf(node)) {
    const auto *carried = runOfCarrier(node);
    if (!carried) {
      break;
    }
    const auto &animation = carrierAnimation(*carried);
    distance += animation.currentView.layoutMetrics.frame.origin - animation.startView.layoutMetrics.frame.origin;
  }
  return distance;
}

// React removes a view between a nested carrier and the carrier that moves it, so the nested carrier moves on from
// the root, where the removal keeps it.
void LayoutAnimationsProxy::moveNestedCarriersOutOf(
    const std::shared_ptr<LightNode> &node,
    TransactionMeta &transaction) const {
  const PropsParserContext propsParserContext{surfaceId_, *contextContainer_};
  for (auto &run : activeSharedTransitionRuns()) {
    if (run.carrier->placement() == CarrierPlacement::NESTED && isLinkedInSubtree(run.carrier, node) &&
        !isInSubtree(carrierAncestorOf(run.carrier), node)) {
      moveNestedCarrierToRoot(run, transaction.filteredMutations, propsParserContext);
      if (restartsAtRoot(run)) {
        const auto target = targetOnScreen(run, propsParserContext);
        run.followsTarget = run.configFollowsTarget;
        startSharedTransition(
            run,
            carrierViewOnScreen(run),
            asCarrierView(target, run.carrier, propsParserContext),
            carrierFrameProps(run, target, carrierViewOnScreen(run), propsParserContext),
            run.config,
            restartContentExit(run));
      }
    }
  }
}

// A running built-in transition interpolates from a start in the space of the moving parent, so a carrier that moves
// to the root starts again from its frame on screen.
bool LayoutAnimationsProxy::restartsAtRoot(const SharedTransitionRun &run) const {
  const auto tag = run.carrier->current.tag;
  if (layoutAnimationPhase(tag) != LayoutAnimationPhase::RUNNING) {
    return false;
  }
  return layoutAnimations_.at(tag).geometryProgress.has_value();
}

// A carrier that changes its frame space keeps its target, shifted by the offset between the spaces.
ShadowView LayoutAnimationsProxy::movedCarrierTarget(const Tag tag, const react::Point offset) const {
  auto target = lightNodes_.at(tag)->current;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    target = it->second.finalView;
  } else if (const auto completedIt = completedAnimations_.find(tag); completedIt != completedAnimations_.end()) {
    target = completedIt->second.animation.finalView;
  }
  target.layoutMetrics.frame.origin += offset;
  return target;
}

// A clipped carrier is the child of the content of its clip, which takes its place in the host.
Tag LayoutAnimationsProxy::carrierParentTag(const std::shared_ptr<LightNode> &carrier) const {
  if (carrier->placement() == CarrierPlacement::AT_ROOT) {
    const auto *run = carrier->isCarrier() ? runOfCarrier(carrier) : nullptr;
    return run && run->clip ? run->clip->content.tag : carrierHostTag(carrier);
  }
  const auto parent = carrier->parent.lock();
  react_native_assert(parent && "A carrier that is not at the root has a parent");
  return parent ? parent->current.tag : surfaceId_;
}

static std::optional<Transform> invertedTransform(const Transform &transform) {
  css::TransformMatrix3D::MatrixArray values{};
  std::ranges::copy(transform.matrix, values.begin());
  css::TransformMatrix3D matrix(values);
  if (!matrix.invert()) {
    return std::nullopt;
  }
  Transform inverted;
  for (size_t i = 0; i < inverted.matrix.size(); ++i) {
    inverted.matrix[i] = static_cast<Float>(matrix[i]);
  }
  return inverted;
}

// The parent of a nested carrier keeps its place in the carrier that moves it, which ends at its own target.
// So the nested carrier ends where its target is in that target, with the transforms below that target.
ShadowView LayoutAnimationsProxy::targetInCarrierSpace(
    const SharedTransitionRun &run,
    const ShadowView &target,
    const PropsParserContext &propsParserContext) const {
  if (run.carrier->placement() != CarrierPlacement::NESTED) {
    return target;
  }
  const auto ancestor = carrierAncestorOf(run.carrier);
  const auto *carried = ancestor ? runOfCarrier(ancestor) : nullptr;
  react_native_assert(carried && "A nested carrier moves in a carrier");
  if (!carried) {
    return target;
  }
  const auto &ancestorTarget = carried->target;
  resolveLightNodeProps(run.target);
  auto view = target;
  view.props = run.target->current.props;
  view.layoutMetrics.frame.origin =
      positionIn(run.target, ancestorTarget, false) - positionIn(run.carrier->parent.lock(), ancestor, true);
  const auto ancestors = collectAncestors(run.target, false);
  auto positions = getAbsolutePositionsForRootPathView(run.target, false);
  const auto depth = std::ranges::find(ancestors, ancestorTarget->current.tag, &Ancestor::tag) - ancestors.begin();
  positions.resize(std::min(positions.size(), static_cast<size_t>(depth)));
  auto transform = parseParentTransforms(ancestors, positions);
  if (const auto above = transformsAboveNestedCarrier(run.carrier, ancestor, view)) {
    const auto &own = ancestors[0];
    const auto below = transform.value_or(resolveTransform(own.ownSize, own.ownSize, own.transform, {}));
    if (const auto inverse = invertedTransform(*above)) {
      const auto origin = getTranslateForTransformOrigin(own.ownSize.width, own.ownSize.height, own.origin);
      const auto inverseAboveInOwnOrigin = Transform::Translate(-origin[0], -origin[1], -origin[2]) * *inverse *
          Transform::Translate(origin[0], origin[1], origin[2]);
      transform = Transform::FromTransformOperation(
          react::TransformOperation(TransformOperationType::Arbitrary), {}, inverseAboveInOwnOrigin * below);
    }
  }
  overrideTransform(view, transform, propsParserContext);
  return view;
}

// The views between a nested carrier and the carrier that moves it keep their transforms during the flight. The view
// is the frame of the nested carrier in its parent.
std::optional<Transform> LayoutAnimationsProxy::transformsAboveNestedCarrier(
    const std::shared_ptr<LightNode> &carrier,
    const std::shared_ptr<LightNode> &ancestor,
    const ShadowView &view) const {
  const auto parent = carrier->parent.lock();
  auto ancestors = collectAncestors(parent, true);
  auto positions = getAbsolutePositionsForRootPathView(parent, true);
  const auto depth = std::ranges::find(ancestors, ancestor->current.tag, &Ancestor::tag) - ancestors.begin();
  positions.resize(std::min(positions.size(), static_cast<size_t>(depth)));
  if (positions.empty()) {
    return std::nullopt;
  }
  const auto &frame = view.layoutMetrics.frame;
  ancestors.insert(ancestors.begin(), Ancestor{.tag = carrier->current.tag, .ownSize = frame.size});
  positions.insert(positions.begin(), positions[0] + frame.origin);
  return parseParentTransforms(ancestors, positions);
}

// The view on screen with its own props, in the space of its parent. The snapshot is relative to the root and may
// be from before an attach in this pull, which returned the carrier to its committed layout.
ShadowView LayoutAnimationsProxy::inParentSpace(const ShadowView &snapshot, const std::shared_ptr<LightNode> &node)
    const {
  auto view = mountedView(node);
  view.layoutMetrics = snapshot.layoutMetrics;
  view.layoutMetrics.frame.origin = snapshot.layoutMetrics.frame.origin - originOnScreen(node->parent.lock());
  return view;
}

react::Point LayoutAnimationsProxy::originOnScreen(const std::shared_ptr<LightNode> &node) const {
  if (const auto *carried = node->placement() == CarrierPlacement::AT_ROOT ? runOfCarrier(node) : nullptr) {
    return carrierViewOnScreen(*carried).layoutMetrics.frame.origin;
  }
  return getAbsolutePositionsForRootPathView(node, true)[0];
}

react::Point LayoutAnimationsProxy::positionIn(
    const std::shared_ptr<LightNode> &node,
    const std::shared_ptr<LightNode> &ancestor,
    const bool useViewsOnScreen) const {
  const auto positions = getAbsolutePositionsForRootPathView(node, useViewsOnScreen);
  size_t depth = 0;
  for (auto pathNode = node; pathNode != ancestor && depth + 1 < positions.size(); pathNode = pathNode->parent.lock()) {
    depth++;
  }
  react_native_assert(isInSubtree(node, ancestor) && "The view is not in the ancestor");
  return positions[0] - positions[depth];
}

// A live carrier that retires because of a new shared tag keeps its frames, and its attach waits for them.
bool LayoutAnimationsProxy::isRetiringContent(const Tag tag) const {
  if (carrierPlacements_.atRoot().empty()) {
    return false;
  }
  const auto node = lightNodes_.find(tag);
  if (node == lightNodes_.end() || !node->second->isExiting()) {
    return false;
  }
  const auto carrier = detachedCarrierOf(node->second);
  return carrier && sharedTransitionRun(carrier->current.tag, SharedTransitionLifecycle::RETIRING);
}

void LayoutAnimationsProxy::retireOrphanedSharedTransitions() const {
  const auto isLive = [this](const auto &node) {
    return isLightNodeMapped(node) && !node->isExiting();
  };
  for (auto &[_, run] : sharedTransitionRuns_) {
    if (run.lifecycle == SharedTransitionLifecycle::ACTIVE && !isLive(run.source) && !isLive(run.target)) {
      retireSharedTransition(run);
    }
  }
}

void LayoutAnimationsProxy::finishCoveredSharedTransitions(
    const std::shared_ptr<LightNode> &topScreen,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  for (auto &[carrierTag, run] : sharedTransitionRuns_) {
    if (run.lifecycle != SharedTransitionLifecycle::ACTIVE) {
      continue;
    }
    // Without an active boundary, the new screen covers every target.
    const bool onTopScreen = topScreen && isInSubtree(run.target, topScreen);
    const bool movesWithAncestor =
        run.carrier->placement() == CarrierPlacement::NESTED && carrierAncestorOf(run.carrier);
    if (!hasLiveTarget(run) || onTopScreen || movesWithAncestor) {
      continue;
    }
    if (hasUnqueuedCarrierFrame(carrierTag)) {
      retireSharedTransition(run);
    } else {
      finishSharedTransition(run, transaction, propsParserContext);
    }
  }
}

void LayoutAnimationsProxy::retireSharedTransition(SharedTransitionRun &run) const {
  react_native_assert(run.lifecycle == SharedTransitionLifecycle::ACTIVE && "The run already retires");
  finishCallback(run, false);
  run.lifecycle = SharedTransitionLifecycle::RETIRING;
}

void LayoutAnimationsProxy::finishRetiringSharedTransitions(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext,
    const bool flushStructuralMutations) const {
  if (!flushStructuralMutations) {
    return;
  }
  for (auto &[carrierTag, run] : sharedTransitionRuns_) {
    if (run.lifecycle == SharedTransitionLifecycle::RETIRING && !hasUnqueuedCarrierFrame(carrierTag)) {
      finishSharedTransition(run, transaction, propsParserContext, false);
    }
  }
}

void LayoutAnimationsProxy::flushSubtreeRemovals(TransactionMeta &transaction) const {
  for (const auto &node : transaction.removedSubtrees) {
    if (isLightNodeMapped(node)) {
      handleSubtreeRemoval(node, transaction);
    }
  }
  if (transaction.surfaceDropped) {
    removeCarriersHostedIn(lightNodes_.at(surfaceId_), transaction);
  }
}

void LayoutAnimationsProxy::scheduleTransitionLifecycleCleanup() const {
  const bool pendingCancellation = transition_ && transition_->updated &&
      transition_->state == TransitionState::CANCELLED &&
      (!uncommittedScreenPop_ || !uncommittedScreenPop_->sourceScreen || uncommittedScreenPop_->cancelled);
  if (pendingCancellation || (uncommittedScreenPop_ && !uncommittedScreenPop_->sourceScreen)) {
    schedulePullOnNextFrame();
  }
}

void LayoutAnimationsProxy::removeFromParent(
    const std::shared_ptr<LightNode> &node,
    ShadowViewMutationList &mutations,
    ShadowViewMutationList &rootMutations) const {
  const auto parent = node->parent.lock();
  react_native_assert((parent || node->presence() == ReactPresence::REMOVED) && "Parent node is nullptr");
  auto *carried = node->isCarrier() ? runOfCarrier(node) : nullptr;
  if (carried) {
    deferRestore({carried->sharedTag, carried->target});
  }
  if (node->placement() == CarrierPlacement::AT_ROOT) {
    if (carried) {
      removeCarrierFromHost(*carried, carrierViewOnScreen(*carried), rootMutations, mutations);
    } else {
      rootMutations.push_back(
          ShadowViewMutation::RemoveMutation(carrierHostTag(node), node->current, carrierHostIndex(node)));
    }
  } else {
    const auto position = parent->positionOf(node);
    react_native_assert(position != -1 && "Removed node not found in its parent");
    auto &parentMutations = parent->current.tag == surfaceId_ ? rootMutations : mutations;
    parentMutations.push_back(
        ShadowViewMutation::RemoveMutation(parent->current.tag, node->current, parent->hostIndex(position)));
  }
  carrierPlacements_.tearDown(node);
  if (carried) {
    finishCallback(*carried, false);
    carried->lifecycle = SharedTransitionLifecycle::FINISHED;
  }
  if (parent) {
    parent->removeChild(node);
  }
  cancelLayoutAnimation(node->current.tag);
}

int LayoutAnimationsProxy::carrierHostIndex(const std::shared_ptr<LightNode> &node) const {
  return carrierPlacements_.indexInHost(node);
}

Tag LayoutAnimationsProxy::carrierHostTag(const std::shared_ptr<LightNode> &node) const {
  return carrierLayers_.at(carrierPlacements_.hostOf(node)).tag;
}

void LayoutAnimationsProxy::insertCarrierIntoHost(
    const SharedTransitionRun &run,
    const ShadowView &view,
    ShadowViewMutationList &mutations) const {
  const auto &node = run.carrier;
  const auto host = carrierHostTag(node);
  const auto index = carrierHostIndex(node);
  if (!run.clip) {
    mutations.push_back(ShadowViewMutation::InsertMutation(host, view, index));
    return;
  }
  const auto &[clip, content, _] = *run.clip;
  mutations.push_back(ShadowViewMutation::CreateMutation(clip));
  mutations.push_back(ShadowViewMutation::InsertMutation(host, clip, index));
  mutations.push_back(ShadowViewMutation::CreateMutation(content));
  mutations.push_back(ShadowViewMutation::InsertMutation(clip.tag, content, 0));
  mutations.push_back(ShadowViewMutation::InsertMutation(content.tag, view, 0));
}

// The Deletes of the clip go with the Deletes of the carrier, which can wait for its frames.
void LayoutAnimationsProxy::removeCarrierFromHost(
    const SharedTransitionRun &run,
    const ShadowView &mounted,
    ShadowViewMutationList &removals,
    ShadowViewMutationList &deletes) const {
  const auto &node = run.carrier;
  const auto host = carrierHostTag(node);
  const auto index = carrierHostIndex(node);
  if (!run.clip) {
    removals.push_back(ShadowViewMutation::RemoveMutation(host, mounted, index));
    return;
  }
  const auto &[clip, content, _] = *run.clip;
  removals.push_back(ShadowViewMutation::RemoveMutation(content.tag, mounted, 0));
  removals.push_back(ShadowViewMutation::RemoveMutation(clip.tag, content, 0));
  removals.push_back(ShadowViewMutation::RemoveMutation(host, clip, index));
  deletes.push_back(ShadowViewMutation::DeleteMutation(content));
  deletes.push_back(ShadowViewMutation::DeleteMutation(clip));
}

// The layer is the last child of its layout root, so React's indices of the other children do not change. On iOS,
// modals show above the root view, so the layer of the surface is attached to the window instead. A layer lives until
// its layout root goes away, so a transition that lands in the pull that starts it does not create and delete it.
void LayoutAnimationsProxy::ensureCarrierLayer(
    const std::shared_ptr<LightNode> &host,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  if (carrierLayers_.contains(host)) {
    return;
  }
  const auto &descriptor = componentDescriptorRegistry_->at("View");
  ShadowView layer;
  layer.componentName = descriptor.getComponentName();
  layer.componentHandle = descriptor.getComponentHandle();
  layer.surfaceId = surfaceId_;
  {
    auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
    layer.tag = sharedTransitionManager_->nextOverlayTag_;
    sharedTransitionManager_->nextOverlayTag_ -= 10;
  }
  layer.props = descriptor.cloneProps(
      propsParserContext,
      nullptr,
      RawProps(folly::dynamic::object("pointerEvents", "none")("importantForAccessibility", "no-hide-descendants")));
#ifdef __APPLE__
  // iOS mounts a view only with a view event emitter.
  layer.eventEmitter = host->current.eventEmitter;
#endif
  layer.layoutMetrics.frame.size = host->current.layoutMetrics.frame.size;
  layer.layoutMetrics.layoutDirection = host->current.layoutMetrics.layoutDirection;
  layer.layoutMetrics.pointScaleFactor = host->current.layoutMetrics.pointScaleFactor;
  carrierLayers_.emplace(host, layer);
  mutations.push_back(ShadowViewMutation::CreateMutation(layer));
  if (!isWindowLayerHost(host)) {
    mutations.push_back(ShadowViewMutation::InsertMutation(
        host->current.tag, layer, host->hostIndex(static_cast<int>(host->children.size()))));
    return;
  }
#ifdef __APPLE__
  // The layer is never inserted, and a recycled view keeps the props of its previous use until an update.
  auto recycledView = layer;
  recycledView.props = descriptor.cloneProps(propsParserContext, nullptr, {});
  recycledView.layoutMetrics = EmptyLayoutMetrics;
  mutations.push_back(ShadowViewMutation::UpdateMutation(recycledView, layer, Tag{0}));
  setSharedTransitionOverlay_(surfaceId_, layer.tag);
#endif
}

// React Native Screens snapshots a screen in the mount that removes it. A layer that this mount creates is not in
// the window for that snapshot, so the layer is created as soon as the surface has a shared view.
void LayoutAnimationsProxy::prepareCarrierLayerInWindow(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  if (!keepsCarrierLayerInWindow() || transaction.surfaceDropped || !topScreen_ ||
      !sharedTransitionManager_->hasNames()) {
    return;
  }
  ensureCarrierLayer(lightNodes_.at(surfaceId_), transaction.filteredMutations, propsParserContext);
}

// A layer goes with its layout root. A layout root that left the light tree before, inside a removed carrier, took the
// layer out of the host tree, so only the Delete of the layer is left.
void LayoutAnimationsProxy::removeCarrierLayersIn(
    const std::shared_ptr<LightNode> &node,
    ShadowViewMutationList &mutations) const {
  for (auto it = carrierLayers_.begin(); it != carrierLayers_.end();) {
    const auto &[host, layer] = *it;
    const bool hostMapped = isLightNodeMapped(host);
    if (hostMapped && !isInSubtree(host, node)) {
      ++it;
      continue;
    }
    react_native_assert(!carrierPlacements_.hostsCarriers(host) && "A carrier layer goes after its carriers");
    if (isWindowLayerHost(host)) {
#ifdef __APPLE__
      setSharedTransitionOverlay_(surfaceId_, std::nullopt);
#endif
      mutations.push_back(ShadowViewMutation::DeleteMutation(layer));
    } else {
      if (hostMapped) {
        mutations.push_back(ShadowViewMutation::RemoveMutation(
            host->current.tag, layer, host->hostIndex(static_cast<int>(host->children.size()))));
      }
#ifdef ANDROID
      // The last frames of the carriers that were in the layer have it as their parent.
      carrierDeletesAfterQueuedFrames_.emplace_back(
          layer.tag, ShadowViewMutationList{ShadowViewMutation::DeleteMutation(layer)});
#else
      mutations.push_back(ShadowViewMutation::DeleteMutation(layer));
#endif
    }
    it = carrierLayers_.erase(it);
  }
}

bool LayoutAnimationsProxy::isWindowLayerHost(const std::shared_ptr<LightNode> &host) const {
  return keepsCarrierLayerInWindow() && host->current.tag == surfaceId_;
}

bool LayoutAnimationsProxy::keepsCarrierLayerInWindow() const {
#ifdef __APPLE__
  return setSharedTransitionOverlay_ != nullptr;
#else
  return false;
#endif
}

// A run that ended keeps the record of its carrier until the run finishes.
const LayoutAnimation &LayoutAnimationsProxy::carrierAnimation(const SharedTransitionRun &run) const {
  const auto tag = run.carrier->current.tag;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    return it->second;
  }
  return completedAnimations_.at(tag).animation;
}

const ShadowView &LayoutAnimationsProxy::carrierViewOnScreen(const SharedTransitionRun &run) const {
  const auto tag = run.carrier->current.tag;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    return currentViewOf(it->second);
  }
  if (const auto it = completedAnimations_.find(tag); it != completedAnimations_.end()) {
    return currentViewOf(it->second.animation);
  }
  return run.carrierStartView;
}

SharedTransitionRun *LayoutAnimationsProxy::runOfCarrier(const std::shared_ptr<LightNode> &node) const {
  const auto it = sharedTransitionRuns_.find(node->current.tag);
  const bool found = it != sharedTransitionRuns_.end() && it->second.carrier == node &&
      it->second.lifecycle != SharedTransitionLifecycle::FINISHED;
  react_native_assert(found && "The node is not a carrier");
  return found ? &it->second : nullptr;
}

SharedTransitionRun *LayoutAnimationsProxy::activeSharedTransitionRun(const SharedTag &sharedTag) const {
  const auto it = std::ranges::find_if(sharedTransitionRuns_, [&sharedTag](const auto &entry) {
    return entry.second.lifecycle == SharedTransitionLifecycle::ACTIVE && entry.second.sharedTag == sharedTag;
  });
  return it == sharedTransitionRuns_.end() ? nullptr : &it->second;
}

SharedTransitionRun *LayoutAnimationsProxy::sharedTransitionRun(
    const Tag carrierTag,
    const SharedTransitionLifecycle lifecycle) const {
  const auto it = sharedTransitionRuns_.find(carrierTag);
  return it != sharedTransitionRuns_.end() && it->second.lifecycle == lifecycle ? &it->second : nullptr;
}

void LayoutAnimationsProxy::handleSharedTransitionsStart(
    const std::shared_ptr<LightNode> &afterTopScreen,
    const std::shared_ptr<LightNode> &beforeTopScreen,
    TransactionMeta &transaction,
    const ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  ReanimatedSystraceSection s1("LayoutAnimationsProxy::handleSharedTransitionsStart");

  if (!beforeTopScreen) {
    return;
  }
  if (!afterTopScreen) {
    finishCoveredSharedTransitions(nullptr, transaction, propsParserContext);
    return;
  }

  if (beforeTopScreen != afterTopScreen) {
    filterSharedTransitionStarts(transaction, propsParserContext);
    adjustForNativePlacement(transaction.transitions);
    for (auto &[sharedTag, collectedTransition] : transaction.transitions) {
      auto &transition = collectedTransition.transition;
      auto &[before, after] = transition.snapshot;
      const auto config = layoutAnimationsManager_->getSharedTransitionConfig(before.tag);
      const auto &afterNode = collectedTransition.nodes[AFTER];
      react_native_assert(afterNode && "Shared transition target not found");
      if (!afterNode) {
        continue;
      }
      const bool sourceDrawsWithinFrame = drawsWithinFrame(before, transition.transform[BEFORE]);
      const auto *continuingRun =
          continueSharedTransitionRun(sharedTag, collectedTransition.nodes, transaction, propsParserContext);
      const bool clipped =
          prepareSharedTransition(collectedTransition, continuingRun, sourceDrawsWithinFrame, propsParserContext);
      warnIfSnapshotIsStale(before, transaction);
      warnIfSnapshotIsStale(after, transaction);
      auto &run = startSharedTransitionRun(
          before,
          clipped ? &transition.clip[BEFORE] : nullptr,
          sourceDrawsWithinFrame,
          sharedTag,
          collectedTransition.nodes,
          config->animation,
          SharedTransitionDriver::TIME,
          config->contentAnimation,
          config->callback,
          transaction,
          propsParserContext);

      run.configFollowsTarget = config->followsTarget;
      run.followsTarget = config->followsTarget;
      waitForTargetWindow(run, afterNode);
      const auto target = targetInCarrierSpace(run, after, propsParserContext);
      startSharedTransition(
          run,
          run.carrierStartView,
          asCarrierView(target, run.carrier, propsParserContext),
          carrierFrameProps(run, target, carrierViewOnScreen(run), propsParserContext),
          config->animation,
          restartContentExit(run),
          moveClipTo(run, transition.clip[AFTER]));
      run.targetAncestorOpacity = transition.ancestorOpacity[AFTER];
    }
    finishCoveredSharedTransitions(afterTopScreen, transaction, propsParserContext);
  } else if (!mutations.empty()) {
    for (auto it = transaction.transitions.begin(); it != transaction.transitions.end();) {
      const auto current = it++;
      auto &[sharedTag, collectedTransition] = *current;
      auto &transition = collectedTransition.transition;
      auto &[before, after] = transition.snapshot;

      auto *activeRun = activeSharedTransitionRun(sharedTag);
      if (!activeRun) {
        continue;
      }
      auto &run = *activeRun;
      const auto &afterNode = collectedTransition.nodes[AFTER];
      react_native_assert(afterNode && "Shared transition target not found");
      if (!afterNode) {
        continue;
      }
      const auto host = layoutRootOf(run.carrier);
      if (afterNode != run.target && (isInOtherWindow(afterNode) || layoutRootOf(afterNode) != host)) {
        transaction.restoreRequests.push_back({sharedTag, afterNode});
        it = transaction.transitions.erase(current);
        continue;
      }
      const auto carrierTag = run.carrier->current.tag;
      const auto phase = layoutAnimationPhase(carrierTag);
      if (phase == LayoutAnimationPhase::NONE) {
        continue;
      }
      const bool targetChanged = run.target != afterNode;
      auto animation = run.config;
      auto followsTarget = run.configFollowsTarget;
      auto configSource = run.configSource;
      auto callback = run.callback;
      if (!targetChanged) {
        if (const auto config = configOfSource(run)) {
          animation = config->animation;
          followsTarget = config->followsTarget;
        }
      } else if (layoutRootOf(collectedTransition.nodes[BEFORE]) == host) {
        const auto config = layoutAnimationsManager_->getSharedTransitionConfig(before.tag);
        if (!config) {
          continue;
        }
        animation = config->animation;
        followsTarget = config->followsTarget;
        configSource = collectedTransition.nodes[BEFORE];
        callback = config->callback;
      }
      if (targetChanged) {
        finishCallback(run, false);
        run.callback = std::move(callback);
        waitForTargetWindow(run, afterNode);
        transaction.restoreRequests.push_back({sharedTag, run.target});
        if (!afterNode->isCarrier()) {
          hideInSharedElement(sharedTag, afterNode);
          transaction.filteredMutations.push_back(createPropsUpdate(
              after,
              cloneViewWithoutOpacity(after, propsParserContext),
              transition.parentTag[AFTER],
              propsParserContext));
        }
      }
      run.target = afterNode;
      const auto targetLayout = targetLayoutOf(afterNode);
      const bool layoutKept = !targetChanged && run.targetLayout == targetLayout;
      run.targetLayout = targetLayout;
      if (phase != LayoutAnimationPhase::QUEUED || targetChanged) {
        run.config = animation;
        run.configFollowsTarget = followsTarget;
        run.configSource = configSource;
      }
      adjustForNativePlacement(collectedTransition, AFTER);
      const bool leavesMovingParent =
          run.carrier->placement() == CarrierPlacement::NESTED && !keepsNesting(run.carrier, run.target);
      if (leavesMovingParent) {
        moveNestedCarrierToRoot(run, transaction.filteredMutations, propsParserContext);
      }
      prepareSharedTransition(collectedTransition, &run, run.sourceDrawsWithinFrame, propsParserContext);
      const auto target = targetInCarrierSpace(run, after, propsParserContext);
      const auto carrierAfter = asCarrierView(target, run.carrier, propsParserContext);
      const auto &clipAfter = transition.clip[AFTER];
      if (phase == LayoutAnimationPhase::QUEUED) {
        run.followsTarget = run.configFollowsTarget;
        run.targetAncestorOpacity = transition.ancestorOpacity[AFTER];
        takeTargetScroll(run);
        updateLayoutAnimationTarget(
            carrierTag,
            carrierAfter,
            carrierFrameProps(run, target, carrierViewOnScreen(run), propsParserContext),
            run.config,
            restartContentExit(run),
            moveClipTo(run, clipAfter));
      } else if (!targetChanged && !leavesMovingParent && followsWithoutRestart(run, carrierAfter)) {
        followSharedTransitionTarget(run, propsParserContext);
      } else if (
          (leavesMovingParent && restartsAtRoot(run)) || targetEndChanged(run, carrierAfter, layoutKept) ||
          (!layoutKept && !followsClipTarget(run, clipAfter))) {
        run.followsTarget = followsTarget;
        run.targetAncestorOpacity = transition.ancestorOpacity[AFTER];
        startSharedTransition(
            run,
            carrierViewOnScreen(run),
            carrierAfter,
            carrierFrameProps(run, target, carrierViewOnScreen(run), propsParserContext),
            animation,
            restartContentExit(run),
            moveClipTo(run, clipAfter));
      } else if (targetChanged) {
        takeTargetScroll(run);
      }
    }
  }
}

void LayoutAnimationsProxy::hideTransitioningViews(
    BeforeOrAfter index,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  ShadowViewMutationList hiddenMutations;
  hiddenMutations.reserve(transaction.transitions.size());
  for (const auto &[sharedTag, collectedTransition] : transaction.transitions) {
    const auto &transition = collectedTransition.transition;
    int indexNum = static_cast<int>(index);
    const auto &shadowView = transition.snapshot[indexNum];
    const auto &parentTag = transition.parentTag[indexNum];
    const auto &node = collectedTransition.nodes[indexNum];
    react_native_assert(node && "Shared transition view not found");
    if (node->isCarrier()) {
      continue;
    }
    hideInSharedElement(sharedTag, node);
    auto m = createPropsUpdate(
        shadowView, cloneViewWithoutOpacity(shadowView, propsParserContext), parentTag, propsParserContext);
    hiddenMutations.push_back(m);
  }
  auto &filteredMutations = transaction.filteredMutations;
  const auto insertionPoint = index == BEFORE ? filteredMutations.begin() : filteredMutations.end();
  filteredMutations.insert(insertionPoint, hiddenMutations.begin(), hiddenMutations.end());
}

// The hide in hideTransitioningViews is not stored in the light tree, so a
// later Update or Insert for the same view carries full opacity and would show
// the view again. Force opacity 0 on every outgoing Update and Insert for a
// hidden view until the restore in cleanupSharedTransitions removes it from
// its shared element.
void LayoutAnimationsProxy::keepTransitioningViewsHidden(
    ShadowViewMutationList &filteredMutations,
    const PropsParserContext &propsParserContext) const {
  const auto hiddenTags = viewTagsKeptHidden();
  if (hiddenTags.empty()) {
    return;
  }
  for (auto &mutation : filteredMutations) {
    const bool writesProps = mutation.type == ShadowViewMutation::Update || mutation.type == ShadowViewMutation::Insert;
    if (writesProps && hiddenTags.contains(mutation.newChildShadowView.tag)) {
      mutation.newChildShadowView = cloneViewWithoutOpacity(mutation.newChildShadowView, propsParserContext);
    }
  }
}

std::optional<SurfaceId>
LayoutAnimationsProxy::onTransitionProgress(int tag, double progress, bool isClosing, bool isGoingForward) {
  if constexpr (!StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    return {};
  }
#ifdef ANDROID
  return {};
#endif
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  updateVisibleScreens(tag, progress, isClosing);
  if (!isClosing && isUncommittedScreenPopSource(tag)) {
    return cancelUncommittedScreenPop();
  }
  // TODO (future): this new approach causes all back transitions to be progress
  // transitions (maybe that's ok?)
  if (isGoingForward) {
    return {};
  }
  if (isClosing) {
    const auto closingIt = lightNodes_.find(tag);
    const auto below =
        closingIt != lightNodes_.end() && closingIt->second ? findScreenBelow(closingIt->second) : nullptr;
    if (!below) {
      return {};
    }
    // A dismissal gesture that the user abandons reports its progress back to zero and no cancel.
    const bool reversed = progress <= 0 && ((transition_ && transition_->progress > 0) || uncommittedScreenPop_);
    if (reversed) {
      return onGestureCancel(tag);
    }
    // The back button menu pops several screens, so the screen below may never show. The screen that the stack
    // reveals reports its own progress right after this event.
    if (!transition_ && isOutOfWindow(nativePlacementKind(below))) {
      return {};
    }
    tag = below->current.tag;
  }
  if (transition_ && (!transition_->targetScreen || tag != transition_->targetScreen->current.tag)) {
    return {};
  }
  if (transition_ && transition_->state == TransitionState::CANCELLED) {
    return {};
  }
  if (!transition_) {
    const auto targetIt = lightNodes_.find(tag);
    if (targetIt == lightNodes_.end() || !targetIt->second || progress >= 1) {
      return {};
    }
    std::shared_ptr<LightNode> sourceScreen;
    if (!uncommittedScreenPop_) {
      sourceScreen = topScreen_ ? findScreenInStackOf(topScreen_, targetIt->second) : nullptr;
      if (!sourceScreen || sourceScreen->current.tag == tag || !visibleScreens_.contains(sourceScreen->current.tag)) {
        return {};
      }
    }
    transition_ = ProgressTransition{
        .sourceScreen = sourceScreen,
        .targetScreen = targetIt->second,
    };
  }
  transition_->progress = progress;
  if (transition_->state == TransitionState::ACTIVE && progress == 1) {
    transition_->state = TransitionState::END;
  }
  transition_->updated = true;
  if (transition_->state == TransitionState::ACTIVE) {
    applyProgressAnimations();
  }
  return surfaceId_;
}

std::optional<SurfaceId> LayoutAnimationsProxy::onGestureCancel(int tag) {
  if constexpr (!StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    return {};
  }
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  markScreenVisible(tag);
  if (isUncommittedScreenPopSource(tag)) {
    return cancelUncommittedScreenPop();
  }

  if (!transition_ || transition_->state == TransitionState::CANCELLED) {
    return {};
  }
  if (transition_->sourceScreen) {
    if (transition_->sourceScreen->current.tag != tag) {
      return {};
    }
  } else {
    const auto sourceIt = lightNodes_.find(tag);
    if (sourceIt == lightNodes_.end() || !sourceIt->second || !isRNSScreen(sourceIt->second) ||
        !isRNSScreen(transition_->targetScreen)) {
      return {};
    }
    const auto sourceScreen = sourceIt->second;
    const auto sourceParent = sourceScreen->parent.lock();
    const auto targetParent = transition_->targetScreen->parent.lock();
    if (sourceScreen == transition_->targetScreen || !sourceParent || sourceParent != targetParent) {
      return {};
    }
    transition_->sourceScreen = sourceScreen;
  }

  transition_->state = TransitionState::CANCELLED;
  transition_->updated = true;
  return surfaceId_;
}

bool LayoutAnimationsProxy::deferSharedTransitionConfigRelease(const Tag tag) {
  if constexpr (!StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    return false;
  }
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (!lightNodes_.contains(tag)) {
    return false;
  }
  deferredSharedTransitionConfigReleases_.insert(tag);
  return true;
}

// A change of the shared tag alone gives no host mutations, so the pull that applies the config is requested here.
void LayoutAnimationsProxy::onSharedTransitionConfigured(const std::vector<Tag> &viewTags) {
  if constexpr (!StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    return;
  }
  auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  if (sharedElements_.empty()) {
    return;
  }
  const auto hiddenTags = hiddenViewTags();
  // A view hidden at mount can show when another view leaves its shared tag.
  const bool mayShowHiddenView =
      std::ranges::any_of(viewTags, [&hiddenTags](const Tag tag) { return hiddenTags.contains(tag); }) ||
      std::ranges::any_of(sharedElements_ | std::views::values, [](const SharedElement &element) {
        return std::ranges::any_of(element.hiddenViews, &HiddenView::hiddenAtMount);
      });
  if (mayShowHiddenView) {
    schedulePullOnNextFrame();
  }
}

void LayoutAnimationsProxy::updateVisibleScreens(const int tag, const double progress, const bool isClosing) const {
  if (progress != 1) {
    return;
  }
  if (isClosing) {
    visibleScreens_.erase(tag);
  } else {
    markScreenVisible(tag);
  }
}

void LayoutAnimationsProxy::markScreenVisible(const int tag) const {
  if (lightNodes_.contains(tag)) {
    visibleScreens_.insert(tag);
  }
}

bool LayoutAnimationsProxy::isUncommittedScreenPopSource(const int tag) const {
  return uncommittedScreenPop_ && uncommittedScreenPop_->sourceScreen &&
      uncommittedScreenPop_->sourceScreen->current.tag == tag;
}

std::optional<SurfaceId> LayoutAnimationsProxy::cancelUncommittedScreenPop() const {
  react_native_assert(uncommittedScreenPop_ && "No uncommitted screen pop to cancel");
  if (uncommittedScreenPop_->cancelled) {
    return {};
  }
  uncommittedScreenPop_->cancelled = true;
  return surfaceId_;
}

void LayoutAnimationsProxy::finishEndedSharedTransitions(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext,
    const bool flushStructuralMutations,
    std::unordered_set<Tag> &preservedTags) const {
  const auto coveringViews = viewsHiddenByContinuingRuns();
  for (auto &[carrierTag, run] : sharedTransitionRuns_) {
    if (run.lifecycle != SharedTransitionLifecycle::ACTIVE) {
      continue;
    }
    const auto blocker = landingBlocker(run, flushStructuralMutations, coveringViews);
    if (blocker == LandingBlocker::NONE) {
      finishSharedTransition(run, transaction, propsParserContext, true);
    } else if (blocker != LandingBlocker::CARRIER_NOT_ENDED) {
      preservedTags.insert(carrierTag);
    }
  }
}

// The carrier stays on screen until the target can show. A view in a hidden view does not show, so a target in a
// view that a continuing run hides waits for that run.
LandingBlocker LayoutAnimationsProxy::landingBlocker(
    const SharedTransitionRun &run,
    const bool flushStructuralMutations,
    const std::vector<std::shared_ptr<LightNode>> &coveringViews) const {
  const auto tag = run.carrier->current.tag;
  if (layoutAnimationPhase(tag) != LayoutAnimationPhase::ENDED) {
    return LandingBlocker::CARRIER_NOT_ENDED;
  }
  if (!flushStructuralMutations) {
    return LandingBlocker::NO_STRUCTURAL_FLUSH;
  }
  if (hasUnqueuedCarrierFrame(tag)) {
    return LandingBlocker::CARRIER_FRAMES_UNQUEUED;
  }
  if (landsWithOtherRuns(run)) {
    return LandingBlocker::LANDS_WITH_OTHER_RUNS;
  }
  if (isDescendantOfAny(run.target, coveringViews)) {
    return LandingBlocker::TARGET_IN_HIDDEN_VIEW;
  }
  // The carrier lands on the target only after the platform places the target.
  if (run.targetOffWindow) {
    return LandingBlocker::TARGET_OFF_WINDOW;
  }
  // UIKit ends each container transition that the user does not drive.
  if (run.targetMovedByContainer) {
    return LandingBlocker::TARGET_MOVED_BY_CONTAINER_TRANSITION;
  }
  return LandingBlocker::NONE;
}

bool LayoutAnimationsProxy::waitsForCoveringRun(
    const SharedTransitionRun &run,
    const std::vector<std::shared_ptr<LightNode>> &coveringViews) const {
  return layoutAnimationPhase(run.carrier->current.tag) == LayoutAnimationPhase::ENDED &&
      isDescendantOfAny(run.target, coveringViews);
}

bool LayoutAnimationsProxy::runContinues(const Tag carrierTag) const {
  return layoutAnimationPhase(carrierTag) != LayoutAnimationPhase::ENDED || hasUnqueuedCarrierFrame(carrierTag);
}

#ifdef ANDROID
bool LayoutAnimationsProxy::isCarrierAnimating(const Tag carrierTag) const {
  return sharedTransitionRun(carrierTag, SharedTransitionLifecycle::ACTIVE) &&
      isQueuedOrRunning(layoutAnimationPhase(carrierTag));
}
#endif

// Nested carriers land with the carrier that moves them, when the last run of the group ends. A nested carrier
// that React moved out of every moving carrier lands on its own.
bool LayoutAnimationsProxy::landsWithOtherRuns(const SharedTransitionRun &run) const {
  if (run.carrier->placement() == CarrierPlacement::NESTED) {
    return carrierAncestorOf(run.carrier) != nullptr;
  }
  return std::ranges::any_of(activeSharedTransitionRuns(), [&](const SharedTransitionRun &nestedRun) {
    return nestedRun.carrier->placement() == CarrierPlacement::NESTED && isCarriedBy(nestedRun.carrier, run.carrier) &&
        runContinues(nestedRun.carrier->current.tag);
  });
}

// A run that ends ends the runs that it carries.
bool LayoutAnimationsProxy::carriesRunningRun(const SharedTransitionRun &run) const {
  return std::ranges::any_of(activeSharedTransitionRuns(), [&](const SharedTransitionRun &nestedRun) {
    return nestedRun.carrier->placement() == CarrierPlacement::NESTED && isCarriedBy(nestedRun.carrier, run.carrier) &&
        layoutAnimationPhase(nestedRun.carrier->current.tag) == LayoutAnimationPhase::RUNNING;
  });
}

std::vector<std::shared_ptr<LightNode>> LayoutAnimationsProxy::viewsHiddenByContinuingRuns() const {
  std::vector<std::shared_ptr<LightNode>> views;
  for (const auto &run : activeSharedTransitionRuns()) {
    if (!runContinues(run.carrier->current.tag)) {
      continue;
    }
    const auto elementIt = sharedElements_.find(run.sharedTag);
    if (elementIt == sharedElements_.end()) {
      continue;
    }
    for (const auto &hiddenView : elementIt->second.hiddenViews) {
      views.push_back(hiddenView.node);
    }
  }
  return views;
}

// The teardown of a nested carrier can remove this carrier and finish its run. A removed carrier does not attach,
// but its animated children show again.
void LayoutAnimationsProxy::finishSharedTransition(
    SharedTransitionRun &run,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext,
    const bool landed) const {
  finishCallback(run, landed);
  finishNestedSharedTransitions(run.carrier, transaction, propsParserContext, landed);
  const bool targetGone = !isLightNodeMapped(run.target) || run.target->isExiting();
  restoreEndsOf(run, transaction);
  if (run.lifecycle != SharedTransitionLifecycle::FINISHED) {
    attachCarrier(run, transaction.filteredMutations, propsParserContext);
  } else if (run.contentExit) {
    restoreContentChildren(*run.contentExit, {}, hiddenViewTags(), transaction.filteredMutations, propsParserContext);
  }
  if (run.restoreCarrierOnFinish) {
    transaction.restoreRequests.push_back({run.sharedTag, run.carrier});
  }
  if (landed && !targetGone && run.contentEntering && run.carrier != run.target) {
    startTargetContentEntering(run, transaction, propsParserContext);
  }
  run.lifecycle = SharedTransitionLifecycle::FINISHED;
  if (!heldEnterings_.empty()) {
    schedulePullOnNextFrame();
  }
}

// A gesture-driven run leaves its source to the screen pop.
void LayoutAnimationsProxy::restoreEndsOf(const SharedTransitionRun &run, TransactionMeta &transaction) const {
  transaction.restoreRequests.push_back(
      {run.sharedTag, run.target, run.driver == SharedTransitionDriver::GESTURE ? nullptr : run.source});
}

// The runs nested in a carrier move with it, so they end when it attaches.
void LayoutAnimationsProxy::finishNestedSharedTransitions(
    const std::shared_ptr<LightNode> &carrier,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext,
    const bool landed) const {
  for (auto &[_, run] : sharedTransitionRuns_) {
    if (run.lifecycle == SharedTransitionLifecycle::ACTIVE && run.carrier->placement() == CarrierPlacement::NESTED &&
        isCarriedBy(run.carrier, carrier)) {
      finishSharedTransition(run, transaction, propsParserContext, landed);
    }
  }
}

// MARK: Content Animation

// A reversed run plays the exit back from the point where it ended, so that the children of an exit that ended
// before the move come back at once.
std::optional<ContentProgressRange> LayoutAnimationsProxy::restartContentExit(SharedTransitionRun &run) const {
  if (!run.contentExit) {
    return std::nullopt;
  }
  auto &exit = *run.contentExit;
  const auto onScreen = contentProgressOnScreen(run);
  exit.range = run.carrier == run.target
      ? ContentProgressRange{.from = std::min(onScreen, exitEndProgress(exit)), .to = 0}
      : ContentProgressRange{.from = onScreen, .to = 1};
  return exit.range;
}

double LayoutAnimationsProxy::contentProgressOnScreen(const SharedTransitionRun &run) const {
  const auto tag = run.carrier->current.tag;
  std::optional<double> animated;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    animated = it->second.contentProgress;
  } else if (const auto it = completedAnimations_.find(tag); it != completedAnimations_.end()) {
    animated = it->second.animation.contentProgress;
  }
  return animated.value_or(run.contentExit->range.from);
}

// Nested carriers and hidden endpoints keep their own opacity. A view that holds one does not animate, its other
// children do.
std::vector<std::shared_ptr<LightNode>> LayoutAnimationsProxy::contentChildren(
    const std::shared_ptr<LightNode> &node,
    const std::unordered_set<Tag> &hiddenTags) const {
  std::unordered_set<Tag> holdingViews;
  const auto keepPathHolding = [&](const std::shared_ptr<LightNode> &view) {
    std::vector<Tag> path;
    for (auto pathNode = view->parent.lock(); pathNode; pathNode = pathNode->parent.lock()) {
      if (pathNode == node) {
        holdingViews.insert(path.begin(), path.end());
        return;
      }
      path.push_back(pathNode->current.tag);
    }
  };
  for (const auto &run : activeSharedTransitionRuns()) {
    if (run.carrier->placement() == CarrierPlacement::NESTED) {
      keepPathHolding(run.carrier);
    }
  }
  for (const auto &[_, element] : sharedElements_) {
    for (const auto &hiddenView : element.hiddenViews) {
      keepPathHolding(hiddenView.node);
    }
  }
  std::vector<std::shared_ptr<LightNode>> children;
  const auto collect = [&](const auto &self, const std::shared_ptr<LightNode> &parent) -> void {
    for (const auto &child : parent->children) {
      const auto tag = child->current.tag;
      if (!isLightNodeMapped(child) || child->isCarrier() || !isViewKind(child->current) || hiddenTags.contains(tag)) {
        continue;
      }
      if (holdingViews.contains(tag)) {
        self(self, child);
      } else {
        children.push_back(child);
      }
    }
  };
  collect(collect, node);
  return children;
}

// A pull can run off the UI thread and must not call worklets, so the tables are built before the pulls of the frame.
void LayoutAnimationsProxy::buildContentExitTables() const {
  if (!std::exchange(waitsForContentExitTables_, false)) {
    return;
  }
  std::optional<std::unordered_set<Tag>> hiddenTags;
  for (auto *run : contentExitRuns()) {
    if (!hiddenTags) {
      hiddenTags = hiddenViewTags();
    }
    auto &exit = *run->contentExit;
    std::vector<std::shared_ptr<LightNode>> children;
    std::ranges::copy_if(
        contentChildren(run->carrier, *hiddenTags), std::back_inserter(children), [&exit](const auto &child) {
          return !exit.children.contains(child->current.tag);
        });
    if (!children.empty()) {
      addContentExitTables(exit, children);
      schedulePullOnNextFrame();
    }
  }
}

void LayoutAnimationsProxy::addContentExitTables(
    ContentExit &exit,
    const std::vector<std::shared_ptr<LightNode>> &children) const {
  std::vector<Snapshot> snapshots;
  jsi::Array valuesList(uiRuntime_, children.size());
  for (std::size_t i = 0; i < children.size(); i++) {
    const auto &snapshot = snapshots.emplace_back(mountedView(children[i]), window_);
    jsi::Object values(uiRuntime_);
    setCurrentValues(uiRuntime_, values, snapshot);
    values.setProperty(uiRuntime_, "windowWidth", snapshot.windowWidth);
    values.setProperty(uiRuntime_, "windowHeight", snapshot.windowHeight);
    valuesList.setValueAtIndex(uiRuntime_, i, values);
  }
  std::vector<std::shared_ptr<const ContentExitTable>> tableOfChild;
  // The worklet catches the error of each exit. An error here comes from a broken result, and no child gets a table.
  LayoutAnimationsManager::runGuardedOnUIRuntime(uiRuntime_, "contentExitTables", [&](jsi::Runtime &rt) {
    try {
      tableOfChild =
          readContentExitTables(rt, exit.buildTables->toJSValue(rt).asObject(rt).asFunction(rt).call(rt, valuesList));
    } catch (const std::exception &error) {
      rt.global()
          .getPropertyAsObject(rt, "console")
          .getPropertyAsFunction(rt, "error")
          .call(
              rt,
              jsi::String::createFromUtf8(
                  rt, std::string("[Reanimated] animateContent: the exit tables of a run failed: ") + error.what()));
    }
  });
  tableOfChild.resize(children.size());
  for (std::size_t i = 0; i < children.size(); i++) {
    exit.children.insert_or_assign(
        children[i]->current.tag,
        ContentChild{
            .node = children[i],
            .table = tableOfChild[i],
            .origin = {static_cast<Float>(snapshots[i].x), static_cast<Float>(snapshots[i].y)},
        });
  }
}

// The exit adds to the own style of the child. The transform is [translate(origin change), ...own, ...exit], so that
// a child turns where its own transform puts it.
ShadowView LayoutAnimationsProxy::withContentStyle(
    const ContentChild &child,
    const ShadowView &view,
    const double ownOpacity,
    const std::optional<double> progress,
    const PropsParserContext &propsParserContext) const {
  if (!progress || !child.table) {
    return cloneViewWithOpacity(view, ownOpacity, propsParserContext);
  }
  const auto sample = child.table->at(*progress);
  if (!child.table->hasGeometry()) {
    return cloneViewWithOpacity(view, ownOpacity * sample.opacity, propsParserContext);
  }
  const auto originChange = Transform::Translate(
      sample.originX ? *sample.originX - child.origin.x : 0, sample.originY ? *sample.originY - child.origin.y : 0, 0);
  const auto own =
      BaseViewProps::resolveTransform(view.layoutMetrics.frame.size, getViewProps(view).transform, TransformOrigin{});
  auto matrix = folly::dynamic::array();
  for (const auto value : (originChange * own * sample.transform).matrix) {
    matrix.push_back(value);
  }
  return cloneViewWithProps(
      view,
      folly::dynamic::object("opacity", ownOpacity * sample.opacity)(
          "transform", folly::dynamic::array(folly::dynamic::object("matrix", std::move(matrix)))),
      propsParserContext);
}

// The light tree does not take synchronous writes, so a view without a layout animation gets its newest
// opacity from them.
double LayoutAnimationsProxy::ownOpacity(const std::shared_ptr<LightNode> &node, const ShadowView &animatedView) const {
  const auto tag = node->current.tag;
  if (layoutAnimationPhase(tag) != LayoutAnimationPhase::NONE) {
    return getViewProps(animatedView).opacity;
  }
  resolveLightNodeProps(node);
  const auto synchronousOpacity = readSynchronousOpacity_ ? readSynchronousOpacity_(tag) : std::nullopt;
  return synchronousOpacity.value_or(getViewProps(node->current).opacity);
}

// Synchronous writes skip pullTransaction. Only pull mutations change the opacity of a hidden view, because a pull
// can hide a carrier before the mutations that move it mount. A child of a carrier with content animation gets the
// opacity of its exit.
void LayoutAnimationsProxy::composeSynchronousProps(UpdatesBatch &updatesBatch) const {
  const auto lock = std::unique_lock<std::recursive_mutex>(mutex);
  const auto hiddenTags = viewTagsKeptHidden();
  std::unordered_map<Tag, double> factors;
  for (const auto *run : contentExitRuns()) {
    const auto &exitChildren = run->contentExit->children;
    for (const auto &child : contentChildren(run->carrier, hiddenTags)) {
      const auto tag = child->current.tag;
      if (const auto it = exitChildren.find(tag);
          it != exitChildren.end() && it->second.table && it->second.mountedProgress) {
        factors[tag] = it->second.table->at(*it->second.mountedProgress).opacity;
      }
    }
  }
  if (hiddenTags.empty() && factors.empty()) {
    return;
  }
  for (auto &[family, props] : updatesBatch) {
    auto opacity = props.get_ptr("opacity");
    if (family->getSurfaceId() != surfaceId_ || !opacity) {
      continue;
    }
    const auto tag = family->getTag();
    if (hiddenTags.contains(tag)) {
      props.erase("opacity");
    } else if (const auto factor = factors.find(tag);
               factor != factors.end() && (opacity->isNumber() || opacity->isNull())) {
      const double ownOpacity = opacity->isNull() ? defaultViewOpacity() : opacity->asDouble();
      *opacity = ownOpacity * factor->second;
    }
  }
  std::erase_if(updatesBatch, [](const auto &update) { return update.second.empty(); });
}

void LayoutAnimationsProxy::applyContentProgress(
    ContentChild &contentChild,
    const std::optional<double> progress,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  const auto &child = contentChild.node;
  const auto tag = child->current.tag;
  const auto fromProgress = contentChild.mountedProgress;
  auto mountedProgress = fromProgress;
  contentChild.mountedProgress = progress;
  // A React Update has no `transform` that removes the exit matrix, so the restore of a table with geometry sends
  // its own Update.
  const bool restoresGeometry = !progress && contentChild.table && contentChild.table->hasGeometry();
  for (auto &mutation : mutations) {
    if ((mutation.type != ShadowViewMutation::Update && mutation.type != ShadowViewMutation::Insert) ||
        mutation.newChildShadowView.tag != tag) {
      continue;
    }
    contentChild.mounted.reset();
    if (mutation.type == ShadowViewMutation::Update) {
      const auto &oldView = mutation.oldChildShadowView;
      mutation.oldChildShadowView =
          withContentStyle(contentChild, oldView, getViewProps(oldView).opacity, mountedProgress, propsParserContext);
    }
    const auto &newView = mutation.newChildShadowView;
    mutation.newChildShadowView =
        withContentStyle(contentChild, newView, ownOpacity(child, newView), progress, propsParserContext);
    // Android does not apply the props of an Insert to a view that exists or that a Create made.
    if (mutation.type == ShadowViewMutation::Update && !restoresGeometry) {
      mountedProgress = progress;
    }
  }
  if (mountedProgress == progress) {
    return;
  }
  const auto &view = mountedView(child);
  const auto opacity = ownOpacity(child, view);
  const auto &mounted = contentChild.mounted;
  const bool isMountedContentCurrent =
      mounted && mounted->source == view && mounted->ownOpacity == opacity && mounted->progress == fromProgress;
  const auto oldView = isMountedContentCurrent
      ? mounted->view
      : withContentStyle(contentChild, view, opacity, fromProgress, propsParserContext);
  auto newView = withContentStyle(contentChild, view, opacity, progress, propsParserContext);
  const auto parent = child->parent.lock();
  mutations.push_back(
      createPropsUpdate(oldView, newView, parent ? parent->current.tag : surfaceId_, propsParserContext));
  contentChild.mounted = MountedContent{
      .source = view,
      .ownOpacity = opacity,
      .progress = progress,
      .view = std::move(newView),
  };
}

// A retiring run keeps the content animation of its children until its carrier attaches.
std::vector<SharedTransitionRun *> LayoutAnimationsProxy::contentExitRuns() const {
  std::vector<SharedTransitionRun *> runs;
  for (auto &[_, run] : sharedTransitionRuns_) {
    const bool animates =
        run.lifecycle == SharedTransitionLifecycle::ACTIVE || run.lifecycle == SharedTransitionLifecycle::RETIRING;
    if (animates && run.contentExit) {
      runs.push_back(&run);
    }
  }
  return runs;
}

// Runs after all other mutations of the pull, so that React updates of the children keep the content style.
// All restores come first, so that a child that moves to another carrier gets the content style of that carrier.
void LayoutAnimationsProxy::composeCarrierContent(
    ShadowViewMutationList &filteredMutations,
    const PropsParserContext &propsParserContext) const {
  std::vector<std::pair<SharedTransitionRun *, std::vector<std::shared_ptr<LightNode>>>> animatedRuns;
  std::optional<std::unordered_set<Tag>> hiddenTags;
  for (auto *run : contentExitRuns()) {
    if (!hiddenTags) {
      hiddenTags = hiddenViewTags();
    }
    auto children = contentChildren(run->carrier, *hiddenTags);
    restoreContentChildren(*run->contentExit, children, *hiddenTags, filteredMutations, propsParserContext);
    animatedRuns.emplace_back(run, std::move(children));
  }
  for (const auto &[run, children] : animatedRuns) {
    auto &exit = *run->contentExit;
    const auto progress = contentProgressOnScreen(*run);
    for (const auto &child : children) {
      const auto it = exit.children.find(child->current.tag);
      if (it == exit.children.end()) {
        waitsForContentExitTables_ = true;
        continue;
      }
      it->second.node = child;
      applyContentProgress(it->second, exitProgressOf(it->second, progress), filteredMutations, propsParserContext);
    }
  }
  if (waitsForContentExitTables_) {
    schedulePullOnNextFrame();
  }
}

void LayoutAnimationsProxy::restoreContentChildren(
    ContentExit &exit,
    const std::vector<std::shared_ptr<LightNode>> &keptChildren,
    const std::unordered_set<Tag> &hiddenTags,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  std::erase_if(exit.children, [&](auto &entry) {
    auto &[tag, contentChild] = entry;
    if (std::ranges::find(keptChildren, contentChild.node) != keptChildren.end()) {
      return false;
    }
    if (!isLightNodeMapped(contentChild.node)) {
      return true;
    }
    if (hiddenTags.contains(tag)) {
      restoreHiddenContentTransform(contentChild, mutations, propsParserContext);
    } else {
      applyContentProgress(contentChild, std::nullopt, mutations, propsParserContext);
    }
    return true;
  });
}

// A hidden endpoint keeps opacity 0 until its reveal, and on Android the reveal sends only the opacity.
void LayoutAnimationsProxy::restoreHiddenContentTransform(
    const ContentChild &contentChild,
    ShadowViewMutationList &mutations,
    const PropsParserContext &propsParserContext) const {
  if (!contentChild.mountedProgress || !contentChild.table || !contentChild.table->hasGeometry()) {
    return;
  }
  const auto &view = mountedView(contentChild.node);
  const auto parent = contentChild.node->parent.lock();
  mutations.push_back(createPropsUpdate(
      withContentStyle(contentChild, view, 0, contentChild.mountedProgress, propsParserContext),
      cloneViewWithOpacity(view, 0, propsParserContext),
      parent ? parent->current.tag : surfaceId_,
      propsParserContext));
}

void LayoutAnimationsProxy::holdTargetEntering(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  if (heldEnterings_.empty() && transaction.entering.empty()) {
    return;
  }
  // The transition is the entering animation of its target.
  const auto isRunTarget = [this](const PendingNodeAnimation &animation) {
    return std::ranges::any_of(activeSharedTransitionRuns(), [&animation](const SharedTransitionRun &run) {
      return run.target == animation.node && run.carrier != run.target;
    });
  };
  std::erase_if(transaction.entering, isRunTarget);
  const auto targetContent = enteringTargetContent();
  std::erase_if(heldEnterings_, [&](const PendingNodeAnimation &held) {
    if (!isLightNodeMapped(held.node) || isRunTarget(held)) {
      return true;
    }
    // A removed child stays hidden until it is gone, and its entering animation does not start.
    if (held.node->isExiting() || targetContent.contains(held.node)) {
      return false;
    }
    startHeldEntering(held, transaction, propsParserContext);
    return true;
  });
  std::erase_if(transaction.entering, [&](const PendingNodeAnimation &entering) {
    if (!targetContent.contains(entering.node)) {
      return false;
    }
    heldEnterings_.push_back(entering);
    return true;
  });
}

std::unordered_set<std::shared_ptr<LightNode>> LayoutAnimationsProxy::enteringTargetContent() const {
  std::unordered_set<std::shared_ptr<LightNode>> content;
  std::optional<std::unordered_set<Tag>> hiddenTags;
  for (const auto &run : activeSharedTransitionRuns()) {
    if (!run.contentEntering || run.carrier == run.target) {
      continue;
    }
    if (!hiddenTags) {
      hiddenTags = hiddenViewTags();
    }
    std::ranges::copy(contentChildren(run.target, *hiddenTags), std::inserter(content, content.end()));
  }
  return content;
}

// The entering animation replaces a layout animation of the child, which jumps to its final layout at opacity 0.
// The Update comes after the React mutations of the pull, so the child stays at opacity 0 until the first frame of
// its entering animation.
void LayoutAnimationsProxy::startHeldEntering(
    const PendingNodeAnimation &held,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  const auto &node = held.node;
  const auto tag = node->current.tag;
  const auto isOfNode = [&node](const PendingLayoutTransition &layout) {
    return layout.node == node;
  };
  const auto queuedLayout = std::ranges::find_if(transaction.layout, isOfNode);
  resolveLightNodeProps(node);
  // A layout animation of this pull holds back the React Update, so the screen still shows the previous view.
  const auto mounted = layoutAnimationViewOnScreen(tag).value_or(
      queuedLayout != transaction.layout.end() ? queuedLayout->before : node->current);
  std::erase_if(transaction.layout, isOfNode);
  cancelLayoutAnimation(tag);
  const auto parent = node->parent.lock();
  transaction.filteredMutations.push_back(createPropsUpdate(
      mounted,
      cloneViewWithOpacity(node->current, 0, propsParserContext),
      parent ? parent->current.tag : surfaceId_,
      propsParserContext));
  startEnteringAnimation(node, held.config);
}

void LayoutAnimationsProxy::startTargetContentEntering(
    const SharedTransitionRun &run,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  for (const auto &child : contentChildren(run.target, hiddenViewTags())) {
    if (const auto heldIt =
            std::ranges::find_if(heldEnterings_, [&child](const auto &held) { return held.node == child; });
        heldIt != heldEnterings_.end()) {
      if (!child->isExiting()) {
        startHeldEntering(*heldIt, transaction, propsParserContext);
        heldEnterings_.erase(heldIt);
      }
      continue;
    }
    const auto tag = child->current.tag;
    if (child->isExiting() || isQueuedOrRunning(layoutAnimationPhase(tag))) {
      continue;
    }
    const auto &view = mountedView(child);
    transaction.filteredMutations.push_back(createPropsUpdate(
        view,
        cloneViewWithOpacity(view, 0, propsParserContext),
        child->parent.lock()->current.tag,
        propsParserContext));
    startEnteringAnimation(child, run.contentEntering, true);
  }
  schedulePullOnNextFrame();
}

void LayoutAnimationsProxy::hideInSharedElement(
    const SharedTag &sharedTag,
    const std::shared_ptr<LightNode> &node,
    const bool hiddenAtMount) const {
  if (!isLightNodeMapped(node)) {
    return;
  }
  forgetHiddenView(node->current.tag);
  sharedElements_[sharedTag].hiddenViews.push_back(HiddenView{.node = node, .hiddenAtMount = hiddenAtMount});
}

// A screen can mount before its boundary becomes active. Its shared view must not show beside the view that flies to
// it.
void LayoutAnimationsProxy::hideInsertedSharedViewsBesideTheirTag(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  for (const auto &[sharedTag, node] : transaction.insertedSharedViews) {
    if (!isLightNodeMapped(node) || node->isExiting() || !isInsideInactiveBoundary(node) ||
        !isSharedTagShownOrMoved(sharedTag, node)) {
      continue;
    }
    hideInSharedElement(sharedTag, node, true);
    transaction.filteredMutations.push_back(createPropsUpdate(
        node->current,
        cloneViewWithoutOpacity(node->current, propsParserContext),
        node->parent.lock()->current.tag,
        propsParserContext));
  }
}

bool LayoutAnimationsProxy::isSharedTagShownOrMoved(
    const SharedTag &sharedTag,
    const std::shared_ptr<LightNode> &except) const {
  if (isSharedTagMoved(sharedTag)) {
    return true;
  }
  auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
  const auto &nameToTags = sharedTransitionManager_->nameToTags_;
  const auto tagsIt = nameToTags.find(sharedTag);
  return tagsIt != nameToTags.end() && std::ranges::any_of(tagsIt->second, [&](const Tag tag) {
           const auto nodeIt = lightNodes_.find(tag);
           return nodeIt != lightNodes_.end() && nodeIt->second != except && isViewKind(nodeIt->second->current) &&
               isOnTopScreen(nodeIt->second);
         });
}

bool LayoutAnimationsProxy::isSharedTagMoved(const SharedTag &sharedTag) const {
  const bool inRun = std::ranges::any_of(sharedTransitionRuns_ | std::views::values, [&](const auto &run) {
    return run.lifecycle != SharedTransitionLifecycle::FINISHED && run.sharedTag == sharedTag;
  });
  return inRun ||
      (uncommittedScreenPop_ &&
       std::ranges::find(uncommittedScreenPop_->endpoints, sharedTag, &ProgressTransitionEndpoint::sharedTag) !=
           uncommittedScreenPop_->endpoints.end());
}

RestoreRequest LayoutAnimationsProxy::withShownEndpoint(const RestoreRequest &request) const {
  const auto &target = request.node;
  if (request.sourceIfTargetGone && (!isLightNodeMapped(target) || target->isExiting())) {
    return {request.sharedTag, request.sourceIfTargetGone};
  }
  return request;
}

bool LayoutAnimationsProxy::showHiddenView(const RestoreRequest &request) const {
  const auto elementIt = sharedElements_.find(request.sharedTag);
  if (elementIt == sharedElements_.end()) {
    return false;
  }
  return std::erase_if(elementIt->second.hiddenViews, [&request](const auto &hiddenView) {
           return hiddenView.node == request.node;
         }) > 0;
}

void LayoutAnimationsProxy::deferRestore(const RestoreRequest &request) const {
  const auto elementIt = sharedElements_.find(request.sharedTag);
  if (elementIt == sharedElements_.end()) {
    return;
  }
  auto &hiddenViews = elementIt->second.hiddenViews;
  const auto hiddenViewIt = std::ranges::find(hiddenViews, request.node, &HiddenView::node);
  if (hiddenViewIt != hiddenViews.end()) {
    hiddenViewIt->restoreDeferred = true;
  }
}

void LayoutAnimationsProxy::forgetHiddenView(const Tag tag) const {
  for (auto &[_, element] : sharedElements_) {
    std::erase_if(element.hiddenViews, [tag](const auto &hiddenView) { return hiddenView.node->current.tag == tag; });
  }
}

std::unordered_set<Tag> LayoutAnimationsProxy::hiddenViewTags() const {
  std::unordered_set<Tag> tags;
  for (const auto &[_, element] : sharedElements_) {
    for (const auto &hiddenView : element.hiddenViews) {
      react_native_assert(isLightNodeMapped(hiddenView.node) && "Hidden view is not mapped");
      tags.insert(hiddenView.node->current.tag);
    }
  }
  return tags;
}

// A child with a held entering animation also stays at opacity 0 until the animation starts.
std::unordered_set<Tag> LayoutAnimationsProxy::viewTagsKeptHidden() const {
  auto tags = hiddenViewTags();
  for (const auto &held : heldEnterings_) {
    tags.insert(held.node->current.tag);
  }
  return tags;
}

// A view on the top screen stays hidden only while a run or the uncommitted screen pop moves it. A view hidden at mount
// below the top screen stays hidden only while another view has its shared tag or a run moves the tag.
void LayoutAnimationsProxy::queuePendingRestores(TransactionMeta &transaction) const {
  if (sharedElements_.empty()) {
    return;
  }
  auto lock = std::unique_lock<std::mutex>(sharedTransitionManager_->mutex_);
  const auto &tagToName = sharedTransitionManager_->tagToName_;
  std::unordered_map<SharedTag, std::vector<Tag>> tagsBySharedTag;
  const auto &nameToTags = sharedTransitionManager_->nameToTags_;
  const auto isLastViewOfSharedTag = [&](const SharedTag &sharedTag, const std::shared_ptr<LightNode> &node) {
    return !isSharedTagMoved(sharedTag) &&
        std::ranges::none_of(
            nameToTags.at(sharedTag),
            [&](const Tag tag) {
              const auto nodeIt = lightNodes_.find(tag);
              return nodeIt != lightNodes_.end() && nodeIt->second != node && isViewKind(nodeIt->second->current);
            }) &&
        !isInExitingSubtree(node);
  };
  for (const auto &[sharedTag, element] : sharedElements_) {
    for (const auto &[node, restoreDeferred, hiddenAtMount] : element.hiddenViews) {
      const auto nameIt = tagToName.find(node->current.tag);
      if (restoreDeferred || nameIt == tagToName.end() || nameIt->second != sharedTag ||
          !hasSharedViewInLayoutRoot(sharedTag, node, tagToName, tagsBySharedTag) ||
          ((isOnTopScreen(node) || (hiddenAtMount && isLastViewOfSharedTag(sharedTag, node))) &&
           !isInSharedTransition(node))) {
        transaction.restoreRequests.push_back({sharedTag, node});
      }
    }
  }
}

bool LayoutAnimationsProxy::isOnTopScreen(const std::shared_ptr<LightNode> &node) const {
  for (auto current = node; current && !current->isExiting(); current = current->parent.lock()) {
    if (current == topScreen_) {
      return true;
    }
  }
  return false;
}

bool LayoutAnimationsProxy::isInSharedTransition(const std::shared_ptr<LightNode> &node) const {
  const bool isInRun = std::ranges::any_of(activeSharedTransitionRuns(), [&node](const SharedTransitionRun &run) {
    return node == run.source || node == run.target;
  });
  return isInRun ||
      (uncommittedScreenPop_ &&
       std::ranges::find(uncommittedScreenPop_->endpoints, node, &ProgressTransitionEndpoint::source) !=
           uncommittedScreenPop_->endpoints.end());
}

void LayoutAnimationsProxy::eraseFinishedSharedTransitionRuns() const {
  if constexpr (!StaticFeatureFlags::getFlag("ENABLE_SHARED_ELEMENT_TRANSITIONS")) {
    return;
  }
  std::erase_if(sharedTransitionRuns_, [](const auto &entry) {
    return entry.second.lifecycle == SharedTransitionLifecycle::FINISHED;
  });
}

void LayoutAnimationsProxy::cleanupSharedTransitions(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  ReanimatedSystraceSection s1("cleanupSharedTransitions");
  auto &filteredMutations = transaction.filteredMutations;
  for (const auto &pendingRequest : transaction.restoreRequests) {
    ReanimatedSystraceSection s("Restore tag");
    const auto request = withShownEndpoint(pendingRequest);
    const auto &node = request.node;
    if (isInSharedTransition(node)) {
      deferRestore(request);
      continue;
    }
    if (node->isCarrier() || isInHeldModal(node) || !showHiddenView(request) || !isLightNodeMapped(node)) {
      continue;
    }
    resolveLightNodeProps(node);
    const auto &view = viewOnScreen(node);
    const auto parent = node->parent.lock();
    react_native_assert(parent && "Parent node is nullptr");
    if (!parent) {
      continue;
    }
    const auto opacity = ownOpacity(node, view);
    filteredMutations.push_back(createPropsUpdate(
        cloneViewWithoutOpacity(view, propsParserContext),
        cloneViewWithOpacity(view, opacity, propsParserContext),
        parent->current.tag,
        propsParserContext));
  }

  std::erase_if(sharedElements_, [](const auto &entry) { return entry.second.hiddenViews.empty(); });
}

// MARK: Position Calculation

// A running or queued layout animation keeps the frame that is on screen in its own record.
// The light node holds the committed layout, which the animation has not reached yet.
// The record of a detached carrier is relative to the root, so its place under its parent
// is the committed layout.
const ShadowView &LayoutAnimationsProxy::viewOnScreen(const std::shared_ptr<LightNode> &node) const {
  if (node->placement() == CarrierPlacement::AT_ROOT) {
    return node->current;
  }
  const auto tag = node->current.tag;
  if (const auto it = layoutAnimations_.find(tag); it != layoutAnimations_.end()) {
    return currentViewOf(it->second);
  }
  if (const auto it = completedAnimations_.find(tag); it != completedAnimations_.end() && !it->second.shouldRemove) {
    return currentViewOf(it->second.animation);
  }
  if (const auto *queued = queuedLayoutStartView(tag)) {
    return *queued;
  }
  return node->current;
}

// A detached ancestor is at the root, so the path from a view to the root ends at it on screen.
bool LayoutAnimationsProxy::endsPathOnScreen(
    const std::shared_ptr<LightNode> &pathNode,
    const std::shared_ptr<LightNode> &node,
    const bool useViewsOnScreen) const {
  return useViewsOnScreen && pathNode != node && pathNode->placement() == CarrierPlacement::AT_ROOT;
}

const ShadowView &LayoutAnimationsProxy::pathView(
    const std::shared_ptr<LightNode> &pathNode,
    const std::shared_ptr<LightNode> &node,
    const bool useViewsOnScreen) const {
  if (const auto *carried = endsPathOnScreen(pathNode, node, useViewsOnScreen) ? runOfCarrier(pathNode) : nullptr) {
    return carrierViewOnScreen(*carried);
  }
  return useViewsOnScreen ? viewOnScreen(pathNode) : pathNode->current;
}

// The offset of a scroll view moves the views in it, not the scroll view.
static react::Point scrollPosition(
    const std::shared_ptr<LightNode> &pathNode,
    const std::shared_ptr<LightNode> &node,
    const ScrollOffsets scrollOffsets) {
  react::Point position;
  const auto &view = pathNode->current;
  if (scrollOffsets == ScrollOffsets::APPLIED && pathNode != node && !strcmp(view.componentName, "ScrollView")) {
    position -= std::static_pointer_cast<const ConcreteState<ScrollViewState>>(view.state)->getData().contentOffset;
  }
  return position;
}

std::vector<react::Point> LayoutAnimationsProxy::getAbsolutePositionsForRootPathView(
    const std::shared_ptr<LightNode> &node,
    const bool useViewsOnScreen,
    const ScrollOffsets scrollOffsets) const {
  std::vector<react::Point> viewsAbsolutePositions;
  auto currentNode = node;
  while (currentNode) {
    const bool endsPath = endsPathOnScreen(currentNode, node, useViewsOnScreen);
    const auto &componentName = currentNode->current.componentName;
    react_native_assert(componentName && "Component name is nullptr");
    react::Point viewPosition = scrollPosition(currentNode, node, scrollOffsets);
    const auto &view = pathView(currentNode, node, useViewsOnScreen);
    const auto parent = currentNode->parent.lock();
    auto origin = view.layoutMetrics.frame.origin;
    // A screen below a header ends at the bottom of its stack. On Android, the frame of a new screen
    // can also start below the header until React Native Screens sends the native frame.
    if (parent && !strcmp(componentName, "RNSScreen") && currentNode->children.size() >= 2) {
      const auto &parentView = useViewsOnScreen ? viewOnScreen(parent) : parent->current;
      origin.y = parentView.layoutMetrics.frame.size.height - view.layoutMetrics.frame.size.height;
    }
    viewPosition += origin;
    viewsAbsolutePositions.emplace_back(viewPosition);
    currentNode = endsPath || (parent && isLayoutRoot(parent)) ? nullptr : parent;
  }
  for (int i = static_cast<int>(viewsAbsolutePositions.size()) - 2; i >= 0; --i) {
    viewsAbsolutePositions[i] += viewsAbsolutePositions[i + 1];
  }
  return viewsAbsolutePositions;
}

#ifdef __APPLE__
// Moves the ancestor at the index, with the views below it, to the position.
static void
moveAncestor(const size_t index, const react::Point position, std::vector<react::Point> &absolutePositions) {
  react_native_assert(index < absolutePositions.size() && "Ancestor outside the absolute positions");
  const auto shift = position - absolutePositions[index];
  for (size_t i = 0; i <= index; ++i) {
    absolutePositions[i] += shift;
  }
}
#endif

// UIKit can show a view outside the view of its React parent, for example in a presented modal, or move it with a
// native view between the two, for example in a bottom sheet. Native views do not change during a pull.
NativePathPlacement LayoutAnimationsProxy::placeNatively(
    std::vector<Ancestor> &ancestors,
    std::vector<react::Point> &absolutePositions,
    const bool settled) const {
  NativePathPlacement result;
#ifdef __APPLE__
  if (!nativeViewPlacement_) {
    return result;
  }
  for (size_t i = 0; i + 1 < ancestors.size(); ++i) {
    // UIKit cannot measure a detached carrier in its React parent, because the carrier is in the overlay.
    if (const auto nodeIt = lightNodes_.find(ancestors[i].tag);
        nodeIt != lightNodes_.end() && nodeIt->second->placement() == CarrierPlacement::AT_ROOT) {
      continue;
    }
    const auto placement = nativeViewPlacement_(surfaceId_, ancestors[i].tag, ancestors[i + 1].tag, settled);
    if (placement.kind == NativeViewPlacement::Kind::MovedInsideReactParent) {
      const auto parentFrameOrigin = absolutePositions[i + 1] - ancestors[i + 1].scrollPosition;
      moveAncestor(i, parentFrameOrigin + placement.origin + ancestors[i].scrollPosition, absolutePositions);
      if (placement.transform.matrix != Transform{}.matrix) {
        ancestors[i].nativeTransform = placement.transform;
      }
      result.placed = true;
    } else if (placement.kind == NativeViewPlacement::Kind::OutsideReactParent) {
      // The position of the ancestor from UIKit replaces the positions of the ancestors above it.
      const auto position = ancestors[i].scrollPosition + placement.origin;
      moveAncestor(i, position, absolutePositions);
      absolutePositions.resize(i + 1);
      result.placed = true;
      result.outsideReactParent =
          AncestorOutsideReactParent{.index = i, .position = position, .transform = placement.transform};
      break;
    }
  }
#endif
  return result;
}

void LayoutAnimationsProxy::adjustForNativePlacement(
    CollectedTransition &collectedTransition,
    const BeforeOrAfter index) const {
  auto &ancestors = collectedTransition.ancestors[index];
  auto &absolutePositions = collectedTransition.absolutePositions[index];
  const auto placement = placeNatively(ancestors, absolutePositions, index == AFTER);
  if (!placement.placed) {
    return;
  }
  auto &transition = collectedTransition.transition;
  transition.snapshot[index].layoutMetrics.frame.origin = absolutePositions[0];
  transition.transform[index] = parseParentTransforms(ancestors, absolutePositions, placement.outsideReactParent);
  parseAncestorOpacityAndClip(ancestors, absolutePositions, transition.ancestorOpacity[index], transition.clip[index]);
}

// A run that starts detaches its carrier, and then UIKit cannot measure the carrier in its React parent.
// The paths were collected before that, so all of them are adjusted before the first run starts.
void LayoutAnimationsProxy::adjustForNativePlacement(CollectedTransitions &transitions) const {
  for (auto &[_, collectedTransition] : transitions) {
    adjustForNativePlacement(collectedTransition, BEFORE);
    adjustForNativePlacement(collectedTransition, AFTER);
  }
}

NativeViewPlacement::Kind LayoutAnimationsProxy::nativePlacementKind(const std::shared_ptr<LightNode> &node) const {
  const auto parent = node ? node->parent.lock() : nullptr;
  return parent ? nativePlacementKind(node, parent) : NativeViewPlacement::Kind::InsideReactParent;
}

NativeViewPlacement::Kind LayoutAnimationsProxy::nativePlacementKind(
    const std::shared_ptr<LightNode> &node,
    const std::shared_ptr<LightNode> &ancestor) const {
#ifdef __APPLE__
  if (nativeViewPlacement_) {
    return nativeViewPlacement_(surfaceId_, node->current.tag, ancestor->current.tag, false).kind;
  }
#endif
  return NativeViewPlacement::Kind::InsideReactParent;
}

NativeViewPlacement::Kind LayoutAnimationsProxy::targetBoundaryPlacementKind(
    const std::shared_ptr<LightNode> &node) const {
  for (auto current = node; current; current = current->parent.lock()) {
    if (isSETBoundary(current)) {
      return nativePlacementKind(current);
    }
  }
  return nativePlacementKind(node);
}

// A source that left the screen before its transition starts, e.g. a sheet dismissed by a swipe, has nothing to fly
// from.
bool LayoutAnimationsProxy::isOffWindow(const std::shared_ptr<LightNode> &node) const {
  const auto placement = nativePlacementKind(node);
  return isOutOfWindow(placement) || placement == NativeViewPlacement::Kind::DifferentWindow;
}

// The carriers of a surface show in its window, so they cannot fly to a boundary in another window.
bool LayoutAnimationsProxy::isInOtherWindow(const std::shared_ptr<LightNode> &target) const {
  return targetBoundaryPlacementKind(target) == NativeViewPlacement::Kind::DifferentWindow;
}

#ifdef __APPLE__
// A reversed run lands on its carrier in the overlay. The parent of the target is where it lands.
bool LayoutAnimationsProxy::isMovedByContainerTransition(const std::shared_ptr<LightNode> &target) const {
  const auto parent = target->parent.lock();
  return isMovedByContainerTransition_ && isLightNodeMapped(target) && !target->isExiting() && parent &&
      isMovedByContainerTransition_(parent->current.tag);
}
#endif

void LayoutAnimationsProxy::waitForTargetWindow(SharedTransitionRun &run, const std::shared_ptr<LightNode> &target)
    const {
  run.targetOffWindow = isOutOfWindow(targetBoundaryPlacementKind(target));
  run.targetWindowDeadline = std::chrono::steady_clock::now() + kTargetWindowWait;
}

// Ends the run that still flies between the views of the shared tag, without landing.
void LayoutAnimationsProxy::endSharedTransitionOf(
    const SharedTag &sharedTag,
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  if (auto *run = activeSharedTransitionRun(sharedTag)) {
    if (hasUnqueuedCarrierFrame(run->carrier->current.tag)) {
      retireSharedTransition(*run);
    } else {
      finishSharedTransition(*run, transaction, propsParserContext);
    }
  }
}

// The target in the space of the root, with the transforms and the opacity of its ancestors, and their clip.
ShadowView LayoutAnimationsProxy::targetOnScreen(
    const SharedTransitionRun &run,
    const PropsParserContext &propsParserContext,
    AncestorClip *clip) const {
  bool placedNatively = false;
  return targetOnScreen(run, propsParserContext, placedNatively, clip);
}

ShadowView LayoutAnimationsProxy::targetOnScreen(
    const SharedTransitionRun &run,
    const PropsParserContext &propsParserContext,
    bool &placedNatively,
    AncestorClip *clip,
    Float *ancestorOpacity) const {
  const auto ancestry = ancestryOf(run);
  const auto &[ancestors, absolutePositions, placement] = ancestry;
  placedNatively = placement.placed;
  auto target = run.target->current;
  target.layoutMetrics.frame.origin = absolutePositions[0];
  overrideTransform(
      target, parseParentTransforms(ancestors, absolutePositions, placement.outsideReactParent), propsParserContext);
  Float opacity = 1;
  AncestorClip ancestorClip;
  parseAncestorOpacityAndClip(ancestors, absolutePositions, opacity, ancestorClip);
  if (opacity != 1) {
    target = cloneViewWithOpacity(target, getViewProps(target).opacity * opacity, propsParserContext);
  }
  if (clip) {
    *clip = fitTargetClip(run, target.layoutMetrics.frame, ancestorClip);
  }
  if (ancestorOpacity) {
    *ancestorOpacity = opacity;
  }
  return target;
}

// A run that fitted its unclipped target to the frame of the view keeps fitting it to that frame.
AncestorClip LayoutAnimationsProxy::fitTargetClip(
    const SharedTransitionRun &run,
    const react::Rect &frame,
    const AncestorClip &clip) const {
  const auto &window = windowFrame();
  if (run.clip && clip.frame == window && run.clip->range.to.frame != window) {
    return {.frame = react::Rect::intersect(frame, window)};
  }
  return clip;
}

TargetLayout LayoutAnimationsProxy::targetLayoutOf(const std::shared_ptr<LightNode> &target) const {
  const auto absolutePositions = getAbsolutePositionsForRootPathView(target, false, ScrollOffsets::IGNORED);
  const auto ancestors = collectAncestors(target, false, ScrollOffsets::IGNORED);
  Float opacity = 1;
  AncestorClip clip;
  parseAncestorOpacityAndClip(ancestors, absolutePositions, opacity, clip);
  return {.frame = {absolutePositions[0], target->current.layoutMetrics.frame.size}, .clip = clip};
}

TargetAncestry LayoutAnimationsProxy::ancestryOf(const SharedTransitionRun &run) const {
  resolveLightNodeProps(run.target);
  TargetAncestry ancestry{
      .ancestors = collectAncestors(run.target, false),
      .absolutePositions = getAbsolutePositionsForRootPathView(run.target, false)};
  ancestry.placement = placeNatively(ancestry.ancestors, ancestry.absolutePositions, true);
  return ancestry;
}

void LayoutAnimationsProxy::takeTargetScroll(SharedTransitionRun &run) const {
  run.targetScroll = run.movesPathWithScroll() ? scrollPositionsOf(run.target) : std::vector<ScrollPosition>{};
}

std::vector<ScrollPosition> LayoutAnimationsProxy::scrollPositionsOf(const std::shared_ptr<LightNode> &target) const {
  std::vector<ScrollPosition> positions;
  for (auto node = target->parent.lock(); node && !isLayoutRoot(node); node = node->parent.lock()) {
    if (!strcmp(node->current.componentName, "ScrollView")) {
      positions.push_back({.tag = node->current.tag, .position = scrollPosition(node, target, ScrollOffsets::APPLIED)});
    }
  }
  return positions;
}

// Only the scroll since targetScroll moves the path, not a transform change of a parent.
react::Point LayoutAnimationsProxy::scrolledDistance(const SharedTransitionRun &run, const TargetAncestry &ancestry)
    const {
  return translationOnScreen(ancestry) - translationOnScreen(withScrollPositions(ancestry, run.targetScroll));
}

TargetAncestry LayoutAnimationsProxy::withScrollPositions(
    TargetAncestry ancestry,
    const std::vector<ScrollPosition> &positions) {
  react::Point shift;
  for (size_t i = ancestry.absolutePositions.size(); i-- > 0;) {
    auto &ancestor = ancestry.ancestors[i];
    if (const auto it = std::ranges::find(positions, ancestor.tag, &ScrollPosition::tag); it != positions.end()) {
      shift += it->position - ancestor.scrollPosition;
      ancestor.scrollPosition = it->position;
    }
    ancestry.absolutePositions[i] += shift;
  }
  return ancestry;
}

// Without the perspective of the parents, a scroll moves each point of the target by the same distance.
react::Point LayoutAnimationsProxy::translationOnScreen(const TargetAncestry &ancestry) const {
  const auto &[ancestors, absolutePositions, placement] = ancestry;
  const auto transform = parentTransformsOf(ancestors, absolutePositions, placement.outsideReactParent);
  const auto &matrix = transform ? transform->matrix : Transform{}.matrix;
  return absolutePositions[0] + react::Point{.x = matrix[12], .y = matrix[13]};
}

AncestorClip LayoutAnimationsProxy::targetClipOf(const SharedTransitionRun &run, const TargetAncestry &ancestry) const {
  Float opacity = 1;
  AncestorClip clip;
  parseAncestorOpacityAndClip(ancestry.ancestors, ancestry.absolutePositions, opacity, clip);
  return fitTargetClip(run, {ancestry.absolutePositions[0], ancestry.ancestors[0].ownSize}, clip);
}

// A built-in transition moves the clip with its geometry, so the clip takes a new target without a restart.
bool LayoutAnimationsProxy::followsClipTarget(SharedTransitionRun &run, const AncestorClip &clip) const {
  if (!run.clip || run.clip->range.to == clip) {
    return true;
  }
  auto *animation = liveGeometryAnimation(run);
  if (!animation || !animation->geometryProgress) {
    return false;
  }
  run.clip->range.to = clip;
  writeSharedTransitionGeometry(run.carrier->current.tag, *animation);
  return true;
}

#ifdef __APPLE__
// UIKit ends a container transition without a React commit.
void LayoutAnimationsProxy::waitForContainerTransitions() const {
  for (auto &run : activeSharedTransitionRuns()) {
    const bool movedBefore = run.targetMovedByContainer;
    run.targetMovedByContainer = isMovedByContainerTransition(run.target);
    if (run.targetMovedByContainer) {
      schedulePullOnNextFrame();
    } else if (movedBefore && !run.targetOffWindow) {
      // A navigation controller takes the target screen out of the window between a push and the pop that reverses it.
      waitForTargetWindow(run, run.target);
    }
  }
}
#endif

// A held start does not start, and a run does not land, until the target boundary joins the window. A run that
// follows its target flies to its end before it stops to wait.
void LayoutAnimationsProxy::followOffWindowTargets(
    TransactionMeta &transaction,
    const PropsParserContext &propsParserContext) const {
  for (auto &[_, run] : sharedTransitionRuns_) {
    if (run.lifecycle != SharedTransitionLifecycle::ACTIVE || !run.targetOffWindow) {
      continue;
    }
    const auto carrierTag = run.carrier->current.tag;
    const bool targetMapped = isLightNodeMapped(run.target);
    if (hasPendingLayoutAnimation(carrierTag) && (!targetMapped || run.target->isExiting())) {
      finishSharedTransition(run, transaction, propsParserContext, false);
      continue;
    }
    const auto placement = targetBoundaryPlacementKind(run.target);
    const bool targetOffWindow = targetMapped && isOutOfWindow(placement);
    const bool waitsForWindow = targetOffWindow && !run.target->isExiting();
    const bool waitEnded = std::chrono::steady_clock::now() >= run.targetWindowDeadline && !carriesRunningRun(run) &&
        (!run.followsTarget || (!isQueuedOrRunning(layoutAnimationPhase(carrierTag)) && !landsWithOtherRuns(run)));
    if ((targetMapped && placement == NativeViewPlacement::Kind::DifferentWindow) || (waitsForWindow && waitEnded)) {
      transaction.restoreRequests.push_back({run.sharedTag, run.source});
      finishSharedTransition(run, transaction, propsParserContext, false);
      continue;
    }
    if (waitsForWindow) {
      schedulePullOnNextFrame();
      continue;
    }
    run.targetOffWindow = false;
    if (!targetMapped || targetOffWindow) {
      continue;
    }
    const auto &config = run.config;
    if (!config) {
      continue;
    }
    AncestorClip clip;
    const auto target = targetInCarrierSpace(run, targetOnScreen(run, propsParserContext, &clip), propsParserContext);
    const auto carrierAfter = asCarrierView(target, run.carrier, propsParserContext);
    const auto frameProps = carrierFrameProps(run, target, carrierViewOnScreen(run), propsParserContext);
    if (hasPendingLayoutAnimation(carrierTag)) {
      run.followsTarget = run.configFollowsTarget;
      takeTargetScroll(run);
      updateLayoutAnimationTarget(
          carrierTag, carrierAfter, frameProps, config, restartContentExit(run), moveClipTo(run, clip));
      continue;
    }
    if (run.followsTarget) {
      followSharedTransitionTarget(run, propsParserContext);
      continue;
    }
    if (!layoutAnimations_.contains(carrierTag) && !completedAnimations_.contains(carrierTag)) {
      continue;
    }
    const auto &animation = carrierAnimation(run);
    if (animation.finalView.layoutMetrics != carrierAfter.layoutMetrics ||
        getViewProps(animation.finalView).transform != getViewProps(carrierAfter).transform ||
        !followsClipTarget(run, clip)) {
      run.followsTarget = run.configFollowsTarget;
      startSharedTransition(
          run,
          carrierViewOnScreen(run),
          carrierAfter,
          frameProps,
          config,
          restartContentExit(run),
          moveClipTo(run, clip));
    }
  }
}

// A covered screen can get its native header frame after the gesture that uncovers it has started.
void LayoutAnimationsProxy::followProgressTargets(const PropsParserContext &propsParserContext) const {
  for (auto &run : activeSharedTransitionRuns()) {
    if (run.driver != SharedTransitionDriver::GESTURE) {
      continue;
    }
    if (!hasLiveTarget(run)) {
      continue;
    }
    const auto carrierTag = run.carrier->current.tag;
    const auto animationIt = layoutAnimations_.find(carrierTag);
    if (animationIt == layoutAnimations_.end()) {
      continue;
    }
    AncestorClip clip;
    const auto after = targetInCarrierSpace(run, targetOnScreen(run, propsParserContext, &clip), propsParserContext);
    if (run.clip) {
      run.clip->range.to = clip;
    }
    const auto carrierAfter = asCarrierView(after, run.carrier, propsParserContext);
    const auto &finalView = animationIt->second.finalView;
    if (finalView.layoutMetrics != carrierAfter.layoutMetrics ||
        SharedTransitionValuesFactory::hasAnimatedChanges(getViewProps(finalView), getViewProps(carrierAfter))) {
      auto frameBase = finalView;
      frameBase.props = animationIt->second.framePropsBase();
      updateLayoutAnimationTarget(
          carrierTag, carrierAfter, carrierFrameProps(run, after, frameBase, propsParserContext), run.config);
    }
  }
}

std::vector<Ancestor> LayoutAnimationsProxy::collectAncestors(
    const std::shared_ptr<LightNode> &node,
    const bool useViewsOnScreen,
    const ScrollOffsets scrollOffsets) const {
  std::vector<Ancestor> ancestors;
  auto currentNode = node;
  while (currentNode) {
    resolveLightNodeProps(currentNode);
    const bool endsPath = endsPathOnScreen(currentNode, node, useViewsOnScreen);
    const auto &view = pathView(currentNode, node, useViewsOnScreen);
    const auto &props = getViewProps(view);
    auto origin = props.transformOrigin;
    const auto &viewSize = view.layoutMetrics.frame.size;
    if (origin.xy[0].unit == facebook::react::UnitType::Percent) {
      origin.xy[0] = {static_cast<float>(viewSize.width * origin.xy[0].value / 100), UnitType::Point};
    } else if (origin.xy[0].unit == facebook::react::UnitType::Undefined) {
      origin.xy[0] = {static_cast<float>(viewSize.width * 0.5), UnitType::Point};
    }
    if (origin.xy[1].unit == facebook::react::UnitType::Percent) {
      origin.xy[1] = {static_cast<float>(viewSize.height * origin.xy[1].value / 100), UnitType::Point};
    } else if (origin.xy[1].unit == facebook::react::UnitType::Undefined) {
      origin.xy[1] = {static_cast<float>(viewSize.height * 0.5), UnitType::Point};
    }
    ancestors.push_back(
        {currentNode->current.tag,
         scrollPosition(currentNode, node, scrollOffsets),
         props.transform,
         origin,
         viewSize,
         props.opacity,
         props.getClipsContentToBounds(),
         props.borderRadii.all.value_or(ValueUnit(0, UnitType::Point))
             .resolve(std::min(viewSize.width, viewSize.height))});
    const auto parent = currentNode->parent.lock();
    currentNode = endsPath || (parent && isLayoutRoot(parent)) ? nullptr : parent;
  }
  return ancestors;
}

// Frames that do not overlap meet in an empty rect on the edge of `frame` that faces `other`.
static react::Rect intersectAtEdge(const react::Rect &frame, const react::Rect &other) {
  const auto x = std::max(frame.origin.x, other.origin.x);
  const auto y = std::max(frame.origin.y, other.origin.y);
  return {
      .origin = {.x = std::min(x, frame.getMaxX()), .y = std::min(y, frame.getMaxY())},
      .size = {
          .width = std::max<Float>(0, std::min(frame.getMaxX(), other.getMaxX()) - x),
          .height = std::max<Float>(0, std::min(frame.getMaxY(), other.getMaxY()) - y)}};
}

// The ancestors draw the view with the product of their opacities and clip it to the frames of those that clip their
// content. The clip takes the border radius of the outermost ancestor that narrows it and ignores the transforms of the
// ancestors. Like the transforms, it covers the path up to the view that the platform shows the view in. A path that
// ends at a carrier at the root ends inside the clip of its run.
void LayoutAnimationsProxy::parseAncestorOpacityAndClip(
    const std::vector<Ancestor> &ancestors,
    const std::vector<react::Point> &absolutePositions,
    Float &opacity,
    AncestorClip &clip) const {
  opacity = 1;
  // The window does not clip anything that is on screen, so it stands for no clip.
  clip = {.frame = windowFrame()};
  const auto narrowClip = [&clip](const react::Rect &frame, const Float borderRadius) {
    const auto narrowed = intersectAtEdge(frame, clip.frame);
    if (narrowed != clip.frame) {
      clip = {.frame = narrowed, .borderRadius = borderRadius};
    }
  };
  for (size_t i = 1; i < absolutePositions.size(); ++i) {
    const auto &ancestor = ancestors[i];
    opacity *= ancestor.opacity;
    if (ancestor.clipsContent) {
      // The absolute position of a scroll view is the position of its content.
      narrowClip(
          {.origin = absolutePositions[i] - ancestor.scrollPosition, .size = ancestor.ownSize}, ancestor.borderRadius);
    }
  }
  if (absolutePositions.size() != ancestors.size()) {
    return;
  }
  const auto pathEnd = lightNodes_.find(ancestors.back().tag);
  if (pathEnd == lightNodes_.end() || pathEnd->second->placement() != CarrierPlacement::AT_ROOT) {
    return;
  }
  if (const auto *carried = pathEnd->second->isCarrier() ? runOfCarrier(pathEnd->second) : nullptr) {
    const auto carrierClip = carrierClipOnScreen(*carried);
    narrowClip(carrierClip.frame, carrierClip.borderRadius);
  }
}

std::optional<Transform> LayoutAnimationsProxy::parseParentTransforms(
    const std::vector<Ancestor> &ancestors,
    const std::vector<react::Point> &absolutePositions,
    const std::optional<AncestorOutsideReactParent> &nativePlacement) const {
  auto transform = parentTransformsOf(ancestors, absolutePositions, nativePlacement);
  if (!transform) {
    return {};
  }
  const auto &targetSize = ancestors[0].ownSize;
  const auto origin = getTranslateForTransformOrigin(targetSize.width, targetSize.height, ancestors[0].origin);
  return Transform::FromTransformOperation(
      react::TransformOperation(TransformOperationType::Arbitrary),
      {},
      Transform::Translate(-origin[0], -origin[1], -origin[2]) * *transform *
          Transform::Translate(origin[0], origin[1], origin[2]));
}

// A view draws its children flat, so only a parent transform that reads z gets them without z.
std::optional<Transform> LayoutAnimationsProxy::parentTransformsOf(
    const std::vector<Ancestor> &ancestors,
    const std::vector<react::Point> &absolutePositions,
    const std::optional<AncestorOutsideReactParent> &nativePlacement) const {
  const auto &targetSize = ancestors[0].ownSize;
  const auto &targetViewPosition = absolutePositions[0];
  const auto originAt = [&targetViewPosition](const react::Point position) {
    TransformOrigin origin;
    origin.xy[0] = {static_cast<float>(position.x - targetViewPosition.x), UnitType::Point};
    origin.xy[1] = {static_cast<float>(position.y - targetViewPosition.y), UnitType::Point};
    return origin;
  };
  std::optional<Transform> result;
  const auto drawInParent = [&result](const Transform &transform) {
    result = result ? transform * (readsZ(transform) ? withFlatZAxis(*result) : *result) : transform;
    result->operations.clear();
  };
  bool parentHasTransform = false;
  for (size_t i = 0; i < absolutePositions.size(); ++i) {
    const auto &ancestor = ancestors[i];
    // The absolute position of a scroll view above the shared view is the position of its content.
    const auto ancestorPosition = absolutePositions[i] - ancestor.scrollPosition;
    if (!ancestor.transform.operations.empty()) {
      auto transformOrigin = ancestor.origin;
      transformOrigin.xy[0].value -= targetViewPosition.x - ancestorPosition.x;
      transformOrigin.xy[1].value -= targetViewPosition.y - ancestorPosition.y;
      drawInParent(resolveTransform(targetSize, ancestor.ownSize, ancestor.transform, transformOrigin));
      parentHasTransform = parentHasTransform || i > 0;
    }
    if (ancestor.nativeTransform) {
      drawInParent(
          resolveTransform(targetSize, ancestor.ownSize, *ancestor.nativeTransform, originAt(ancestorPosition)));
      parentHasTransform = true;
    }
  }
  if (nativePlacement && nativePlacement->transform.matrix != Transform{}.matrix) {
    const auto &ancestor = ancestors[nativePlacement->index];
    const auto position = nativePlacement->position - ancestor.scrollPosition;
    drawInParent(resolveTransform(targetSize, ancestor.ownSize, nativePlacement->transform, originAt(position)));
    parentHasTransform = true;
  }
  // A transform of the target alone stays in its props, so that JS decomposes it.
  return parentHasTransform ? result : std::nullopt;
}

// A transform reads z when z changes x, y or w. A 360deg turn leaves float errors in x and y, not in w.
bool LayoutAnimationsProxy::readsZ(const Transform &transform) {
  constexpr Float tolerance = 1e-5;
  return transform.at(2, 3) != 0 || std::abs(transform.at(2, 0)) > tolerance ||
      std::abs(transform.at(2, 1)) > tolerance;
}

Transform LayoutAnimationsProxy::withFlatZAxis(Transform transform) {
  for (const auto i : {2, 6, 8, 9, 11, 14}) {
    transform.matrix[i] = 0;
  }
  transform.matrix[10] = 1;
  return transform;
}

// The methods resolveTransform and getTranslateForTransformOrigin are sourced
// from:
// https://github.com/facebook/react-native/blob/v0.83.0/packages/react-native/ReactCommon/react/renderer/components/view/BaseViewProps.cpp#L588
// We need a copy of these methods to modify the `resolveTransform` method
// to accept the transform origin as a parameter instead of as a class field,
// and to resolve percent operations with the size of the view that owns them.
react::Transform LayoutAnimationsProxy::resolveTransform(
    const react::Size &originFrameSize,
    const react::Size &ownSize,
    const Transform &transform,
    const TransformOrigin &transformOrigin) const {
  auto transformMatrix = Transform{};
  if (transform.operations.size() == 1 &&
      transform.operations[0].type == facebook::react::TransformOperationType::Arbitrary) {
    transformMatrix = transform;
  } else {
    for (const auto &operation : transform.operations) {
      transformMatrix = transformMatrix * Transform::FromTransformOperation(operation, ownSize, transform);
    }
  }

  if (transformOrigin.isSet()) {
    std::array<float, 3> translateOffsets =
        getTranslateForTransformOrigin(originFrameSize.width, originFrameSize.height, transformOrigin);
    transformMatrix = Transform::Translate(translateOffsets[0], translateOffsets[1], translateOffsets[2]) *
        transformMatrix * Transform::Translate(-translateOffsets[0], -translateOffsets[1], -translateOffsets[2]);
  }

  return transformMatrix;
}

std::array<float, 3> LayoutAnimationsProxy::getTranslateForTransformOrigin(
    float viewWidth,
    float viewHeight,
    const TransformOrigin &transformOrigin) const {
  const float viewCenterX = viewWidth / 2;
  const float viewCenterY = viewHeight / 2;

  std::array<float, 3> origin = {viewCenterX, viewCenterY, transformOrigin.z};

  for (int i = 0; i < static_cast<int>(transformOrigin.xy.size()); ++i) {
    const auto &currentOrigin = transformOrigin.xy[i];
    if (currentOrigin.unit == UnitType::Point) {
      origin[i] = currentOrigin.value;
    } else if (currentOrigin.unit == UnitType::Percent) {
      origin[i] = ((i == 0) ? viewWidth : viewHeight) * currentOrigin.value / 100.0f;
    }
  }

  const float newTranslateX = -viewCenterX + origin[0];
  const float newTranslateY = -viewCenterY + origin[1];
  const float newTranslateZ = origin[2];

  return {newTranslateX, newTranslateY, newTranslateZ};
}

} // namespace reanimated
