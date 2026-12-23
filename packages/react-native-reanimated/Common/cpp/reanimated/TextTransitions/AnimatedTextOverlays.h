#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>
#include <reanimated/TextTransitions/AnimatedText.h>
#include <reanimated/TextTransitions/AnimatedWordViews.h>

#include <react/renderer/attributedstring/AttributedString.h>
#include <react/renderer/mounting/MountingOverrideDelegate.h>
#include <react/renderer/mounting/ShadowTree.h>

#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace reanimated {

using namespace facebook::react;

// Draws the animated words of a text in separate views (overlays), so that each word can be animated on its own.
//
// React Native passes us its list of view changes before it applies them to the screen. For each animated word we add
// changes to that list: the paragraph draws the word transparent, and an overlay draws it in the same place.
class AnimatedTextOverlays : public MountingOverrideDelegate,
                             public std::enable_shared_from_this<AnimatedTextOverlays> {
 public:
  explicit AnimatedTextOverlays(std::shared_ptr<const ContextContainer> contextContainer);

  void registerSurface(const ShadowTree &shadowTree);

  bool shouldOverridePullTransaction() const override;
  std::optional<MountingTransaction> pullTransaction(
      SurfaceId surfaceId,
      MountingTransaction::Number number,
      const TransactionTelemetry &telemetry,
      ShadowViewMutationList reactMutations) const override;

 private:
  struct MountedParagraph {
    ShadowView paragraphView;
    // The text that the view draws. It differs from the text in `paragraphView` when some words are hidden.
    State::Shared drawnState;
    Tag parentTag;
    std::map<WordKey, ShadowView> overlays;
  };

  struct MountedSurface {
    std::weak_ptr<const MountingCoordinator> mountingCoordinator;
    bool isRegistered{false};
    std::vector<std::pair<ShadowTreeRevision::Number, ShadowViewMutationList>> unprocessedMutations;

    std::unordered_map<Tag, MountedParagraph> paragraphs;
    std::unordered_set<Tag> paragraphsToUpdate;

    // Overlays are the last children of a view, so that the positions used by React Native stay correct.
    std::unordered_map<Tag, int> reactChildrenCounts;
    std::unordered_map<Tag, std::vector<Tag>> overlayTagsByParent;
  };

  static void processReactMutations(MountedSurface &surface, const ShadowViewMutationList &reactMutations);
  static void saveParagraph(MountedSurface &surface, const ShadowView &paragraphView, Tag parentTag);

  void updateParagraph(MountedSurface &surface, MountedParagraph &paragraph, ShadowViewMutationList &mutations) const;
  static std::vector<WordInParagraph> findAnimatedWords(const ShadowView &paragraphView);
  static void drawText(MountedParagraph &paragraph, const AttributedString &newText, ShadowViewMutationList &mutations);

  void drawOverlays(
      MountedSurface &surface,
      MountedParagraph &paragraph,
      const std::vector<LocatedWord> &words,
      ShadowViewMutationList &mutations) const;
  static void addInsertMutations(
      MountedSurface &surface,
      Tag parentTag,
      const ShadowView &overlay,
      ShadowViewMutationList &mutations);
  static void addRemoveMutations(
      MountedSurface &surface,
      Tag parentTag,
      const ShadowView &overlay,
      ShadowViewMutationList &mutations);

  const std::shared_ptr<const ContextContainer> contextContainer_;

  mutable std::mutex surfacesMutex_;
  mutable std::unordered_map<SurfaceId, MountedSurface> surfaces_;
};

} // namespace reanimated
