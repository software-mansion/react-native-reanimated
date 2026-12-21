#include <reanimated/TextTransitions/AnimatedTextOverlays.h>
#include <reanimated/Tools/ReanimatedSystraceSection.h>

#include <react/renderer/mounting/Differentiator.h>

#include <algorithm>
#include <cstring>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace reanimated {

namespace {

bool isParagraph(const ShadowView &view) {
  return !strcmp(view.componentName, "Paragraph") && view.state;
}

ShadowViewMutationList getMutationsThatMount(const RootShadowNode::Shared &root) {
  if (!root) {
    return {};
  }

  const auto emptyRoot = root->ShadowNode::clone({.children = ShadowNode::emptySharedShadowNodeSharedList()});
  return calculateShadowViewMutations(*emptyRoot, *root);
}

} // namespace

AnimatedTextOverlays::AnimatedTextOverlays(std::shared_ptr<const ContextContainer> contextContainer)
    : contextContainer_(std::move(contextContainer)) {}

void AnimatedTextOverlays::registerSurface(const ShadowTree &shadowTree) {
  const auto surfaceId = shadowTree.getSurfaceId();
  const auto mountingCoordinator = shadowTree.getMountingCoordinator();

  {
    std::lock_guard lock(surfacesMutex_);
    const auto surfaceIt = surfaces_.find(surfaceId);
    if (surfaceIt != surfaces_.end() && surfaceIt->second.mountingCoordinator.lock() == mountingCoordinator) {
      return;
    }

    std::erase_if(surfaces_, [](const auto &entry) { return entry.second.mountingCoordinator.expired(); });
    surfaces_[surfaceId] = {.mountingCoordinator = mountingCoordinator};
  }

  mountingCoordinator->setMountingOverrideDelegate(weak_from_this());
  const auto mountedRevision = mountingCoordinator->getBaseRevision();
  const auto mountedViews = getMutationsThatMount(mountedRevision.rootShadowNode);

  std::lock_guard lock(surfacesMutex_);
  auto &surface = surfaces_[surfaceId];
  processReactMutations(surface, mountedViews);

  for (const auto &[revisionNumber, reactMutations] : surface.unprocessedMutations) {
    if (revisionNumber > mountedRevision.number) {
      processReactMutations(surface, reactMutations);
    }
  }

  surface.unprocessedMutations.clear();
  surface.isRegistered = true;
}

bool AnimatedTextOverlays::shouldOverridePullTransaction() const {
  return true;
}

std::optional<MountingTransaction> AnimatedTextOverlays::pullTransaction(
    SurfaceId surfaceId,
    MountingTransaction::Number number,
    const TransactionTelemetry &telemetry,
    ShadowViewMutationList reactMutations) const {
  ReanimatedSystraceSection s("AnimatedTextOverlays::pullTransaction");
  std::lock_guard lock(surfacesMutex_);
  auto &surface = surfaces_[surfaceId];

  if (!surface.isRegistered) {
    surface.unprocessedMutations.emplace_back(telemetry.getRevisionNumber(), reactMutations);
    return MountingTransaction{surfaceId, number, std::move(reactMutations), telemetry};
  }

  ShadowViewMutationList overlayRemovals;

  for (const auto &mutation : reactMutations) {
    if (mutation.type != ShadowViewMutation::Remove) {
      continue;
    }
    const auto paragraphIt = surface.paragraphs.find(mutation.oldChildShadowView.tag);
    if (paragraphIt == surface.paragraphs.end()) {
      continue;
    }
    for (const auto &[_, overlay] : paragraphIt->second.overlays) {
      addRemoveMutations(surface, paragraphIt->second.parentTag, overlay, overlayRemovals);
    }
  }

  processReactMutations(surface, reactMutations);
  auto allMutations = std::move(reactMutations);
  allMutations.insert(allMutations.begin(), overlayRemovals.begin(), overlayRemovals.end());

  for (const auto paragraphTag : surface.paragraphsToUpdate) {
    if (const auto paragraphIt = surface.paragraphs.find(paragraphTag); paragraphIt != surface.paragraphs.end()) {
      updateParagraph(surface, paragraphIt->second, allMutations);
    }
  }
  surface.paragraphsToUpdate.clear();

  return MountingTransaction{surfaceId, number, std::move(allMutations), telemetry};
}

void AnimatedTextOverlays::processReactMutations(
    MountedSurface &surface,
    const ShadowViewMutationList &reactMutations) {
  for (const auto &mutation : reactMutations) {
    if (mutation.mutatedViewIsVirtual()) {
      continue;
    }

    switch (mutation.type) {
      case ShadowViewMutation::Insert:
        surface.reactChildrenCounts[mutation.parentTag]++;
        saveParagraph(surface, mutation.newChildShadowView, mutation.parentTag);
        break;

      case ShadowViewMutation::Update:
        saveParagraph(surface, mutation.newChildShadowView, mutation.parentTag);
        break;

      case ShadowViewMutation::Remove:
        if (--surface.reactChildrenCounts[mutation.parentTag] == 0) {
          surface.reactChildrenCounts.erase(mutation.parentTag);
        }
        surface.paragraphs.erase(mutation.oldChildShadowView.tag);
        break;

      default:
        break;
    }
  }
}

void AnimatedTextOverlays::saveParagraph(MountedSurface &surface, const ShadowView &paragraphView, Tag parentTag) {
  if (!isParagraph(paragraphView) ||
      (!surface.paragraphs.contains(paragraphView.tag) &&
       !dynamic_cast<const AnimatedParagraphProps *>(paragraphView.props.get()))) {
    return;
  }

  auto &paragraph = surface.paragraphs[paragraphView.tag];
  if (paragraph.paragraphView.state != paragraphView.state) {
    paragraph.drawnState = paragraphView.state;
  }
  paragraph.paragraphView = paragraphView;
  paragraph.parentTag = parentTag;
  surface.paragraphsToUpdate.insert(paragraphView.tag);
}

void AnimatedTextOverlays::updateParagraph(
    MountedSurface &surface,
    MountedParagraph &paragraph,
    ShadowViewMutationList &mutations) const {
  const auto animatedWords = findAnimatedWords(paragraph.paragraphView);
  if (animatedWords.empty() && paragraph.overlays.empty()) {
    return;
  }

  const auto locatedWords = locateWords(animatedWords, paragraph.paragraphView);
  const auto textWithHiddenWords = hideWords(getParagraphText(paragraph.paragraphView.state), locatedWords);

  drawText(paragraph, textWithHiddenWords, mutations);
  drawOverlays(surface, paragraph, locatedWords, mutations);
}

std::vector<WordInParagraph> AnimatedTextOverlays::findAnimatedWords(const ShadowView &paragraphView) {
  const auto *props = dynamic_cast<const AnimatedParagraphProps *>(paragraphView.props.get());
  if (!props) {
    return {};
  }

  std::vector<WordInParagraph> words;
  size_t fragmentBegin = 0;
  for (const auto &fragment : getParagraphText(paragraphView.state).getFragments()) {
    const auto textTag = fragment.parentShadowView.tag;
    const auto it = props->texts.find(textTag);
    if (it != props->texts.end() && it->second.fullText == fragment.string) {
      for (const auto &word : it->second.animatedWords) {
        const auto wordBegin = fragmentBegin + word.begin;
        words.push_back({.key = {textTag, word.id}, .begin = wordBegin, .end = wordBegin + word.text.size()});
      }
    }
    fragmentBegin += fragment.string.size();
  }
  return words;
}

void AnimatedTextOverlays::drawText(
    MountedParagraph &paragraph,
    const AttributedString &newText,
    ShadowViewMutationList &mutations) {
  if (getParagraphText(paragraph.drawnState) == newText) {
    return;
  }

  auto oldView = paragraph.paragraphView;
  oldView.state = paragraph.drawnState;

  auto newView = paragraph.paragraphView;
  newView.state = createStateWithText(paragraph.paragraphView, newText);
  paragraph.drawnState = newView.state;

  mutations.push_back(ShadowViewMutation::UpdateMutation(oldView, newView, paragraph.parentTag));
}

void AnimatedTextOverlays::drawOverlays(
    MountedSurface &surface,
    MountedParagraph &paragraph,
    const std::vector<LocatedWord> &words,
    ShadowViewMutationList &mutations) const {
  std::erase_if(paragraph.overlays, [&](const auto &entry) {
    const auto &[key, overlay] = entry;
    if (std::ranges::any_of(words, [&](const auto &locatedWord) { return locatedWord.word.key == key; })) {
      return false;
    }
    addRemoveMutations(surface, paragraph.parentTag, overlay, mutations);
    return true;
  });

  for (const auto &locatedWord : words) {
    const auto overlayIt = paragraph.overlays.find(locatedWord.word.key);

    if (overlayIt == paragraph.overlays.end()) {
      const auto newOverlay = drawWordInOverlay(
          createOverlay(paragraph.paragraphView, *contextContainer_), paragraph.paragraphView, locatedWord);
      addInsertMutations(surface, paragraph.parentTag, newOverlay, mutations);
      paragraph.overlays.emplace(locatedWord.word.key, newOverlay);
      continue;
    }

    auto &overlay = overlayIt->second;
    const auto updatedOverlay = drawWordInOverlay(overlay, paragraph.paragraphView, locatedWord);
    if (updatedOverlay != overlay) {
      mutations.push_back(ShadowViewMutation::UpdateMutation(overlay, updatedOverlay, paragraph.parentTag));
      overlay = updatedOverlay;
    }
  }
}

void AnimatedTextOverlays::addInsertMutations(
    MountedSurface &surface,
    Tag parentTag,
    const ShadowView &overlay,
    ShadowViewMutationList &mutations) {
  auto &overlayTags = surface.overlayTagsByParent[parentTag];
  const auto index = surface.reactChildrenCounts[parentTag] + static_cast<int>(overlayTags.size());
  overlayTags.push_back(overlay.tag);

  mutations.push_back(ShadowViewMutation::CreateMutation(overlay));
  mutations.push_back(ShadowViewMutation::InsertMutation(parentTag, overlay, index));
}

void AnimatedTextOverlays::addRemoveMutations(
    MountedSurface &surface,
    Tag parentTag,
    const ShadowView &overlay,
    ShadowViewMutationList &mutations) {
  auto &overlayTags = surface.overlayTagsByParent[parentTag];
  const auto overlayTagIt = std::ranges::find(overlayTags, overlay.tag);
  const auto index = surface.reactChildrenCounts[parentTag] + static_cast<int>(overlayTagIt - overlayTags.begin());

  overlayTags.erase(overlayTagIt);
  if (overlayTags.empty()) {
    surface.overlayTagsByParent.erase(parentTag);
  }

  mutations.push_back(ShadowViewMutation::RemoveMutation(parentTag, overlay, index));
  mutations.push_back(ShadowViewMutation::DeleteMutation(overlay));
}

} // namespace reanimated
