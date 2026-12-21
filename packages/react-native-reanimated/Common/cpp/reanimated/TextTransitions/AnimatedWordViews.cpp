#include <reanimated/TextTransitions/AnimatedWordViews.h>
#include <reanimated/TextTransitions/AttributedStringSlice.h>
#include <reanimated/TextTransitions/ParagraphLayout.h>
#include <reanimated/Tools/ReanimatedTags.h>

#include <folly/dynamic.h>
#include <react/renderer/componentregistry/ComponentDescriptorRegistry.h>
#include <react/renderer/components/text/ParagraphShadowNode.h>
#include <react/renderer/textlayoutmanager/TextLayoutManagerExtended.h>

#include <memory>
#include <utility>
#include <vector>

namespace reanimated {

namespace {

const ParagraphState &getParagraphState(const State::Shared &state) {
  return static_cast<const ParagraphShadowNode::ConcreteState &>(*state).getData();
}

const ParagraphProps &getParagraphProps(const ShadowView &paragraph) {
  return static_cast<const ParagraphProps &>(*paragraph.props);
}

// An overlay is a sibling of the paragraph, so it does not get the opacity and the transform of the paragraph.
bool canHaveOverlays(const ShadowView &paragraph) {
  const auto &props = getParagraphProps(paragraph);
  return paragraph.layoutMetrics.displayType != DisplayType::None && props.opacity == 1 &&
      props.resolveTransform(paragraph.layoutMetrics).matrix == Transform::Identity().matrix;
}

State::Shared createParagraphState(ParagraphState paragraphState, const ShadowView &paragraphView) {
#ifdef ANDROID

  auto &layout = paragraphState.measuredLayout;
  const auto textLayoutManager = paragraphState.layoutManager.lock();

  if (layout.preparedTextLayout && textLayoutManager) {
    layout.preparedTextLayout = TextLayoutManagerExtended(*textLayoutManager)
                                    .prepareLayout(
                                        paragraphState.attributedString,
                                        paragraphState.paragraphAttributes,
                                        {.pointScaleFactor = paragraphView.layoutMetrics.pointScaleFactor,
                                         .surfaceId = paragraphView.surfaceId},
                                        layout.layoutConstraints);
  }
#endif

  return std::make_shared<const ParagraphShadowNode::ConcreteState>(
      std::make_shared<const ParagraphState>(std::move(paragraphState)), *paragraphView.state);
}

} // namespace

const AttributedString &getParagraphText(const State::Shared &state) {
  return getParagraphState(state).attributedString;
}

std::vector<LocatedWord> locateWords(const std::vector<WordInParagraph> &words, const ShadowView &paragraphView) {
  if (words.empty() || !canHaveOverlays(paragraphView)) {
    return {};
  }

  const auto &layoutMetrics = paragraphView.layoutMetrics;
  const auto contentFrame = layoutMetrics.getContentFrame();
  const auto contentOriginInParent = layoutMetrics.frame.origin + contentFrame.origin;

  ParagraphLayout paragraphLayout(
      getParagraphState(paragraphView.state),
      getParagraphProps(paragraphView).paragraphAttributes,
      layoutMetrics,
      paragraphView.surfaceId);
  std::vector<LocatedWord> locatedWords;

  for (const auto &word : words) {
    auto frame = paragraphLayout.findFrame(word.begin, word.end);
    const auto isVisible = frame && frame->getMidY() <= contentFrame.size.height;
    if (isVisible) {
      frame->origin += contentOriginInParent;
      locatedWords.push_back({.word = word, .frame = *frame});
    }
  }

  return locatedWords;
}

AttributedString hideWords(const AttributedString &reactText, const std::vector<LocatedWord> &words) {
  if (words.empty()) {
    return reactText;
  }

  AttributedString::Fragments newFragments;
  const auto append = [&](const AttributedString &text) {
    newFragments.insert(newFragments.end(), text.getFragments().begin(), text.getFragments().end());
  };
  size_t previousWordEnd = 0;

  for (const auto &[word, _] : words) {
    append(sliceAttributedString(reactText, previousWordEnd, word.begin));

    auto hiddenWord = sliceAttributedString(reactText, word.begin, word.end);
    for (auto &fragment : hiddenWord.getFragments()) {
      fragment.textAttributes.foregroundColor = clearColor();
      fragment.textAttributes.textShadowColor = clearColor();
      fragment.textAttributes.textDecorationLineType = TextDecorationLineType::None;
    }
    append(hiddenWord);

    previousWordEnd = word.end;
  }
  append(sliceAttributedString(reactText, previousWordEnd, reactText.getString().size()));

  auto newText = reactText;
  newText.getFragments() = std::move(newFragments);
  return newText;
}

State::Shared createStateWithText(const ShadowView &paragraphView, const AttributedString &newText) {
  auto newState = getParagraphState(paragraphView.state);
  newState.attributedString = newText;
  return createParagraphState(std::move(newState), paragraphView);
}

ShadowView createOverlay(const ShadowView &paragraphView, const ContextContainer &contextContainer) {
  const auto componentDescriptorRegistry =
      contextContainer
          .at<std::weak_ptr<const ComponentDescriptorRegistry>>("ComponentDescriptorRegistry_DO_NOT_USE_PRETTY_PLEASE")
          .lock();
  const folly::dynamic props = folly::dynamic::object("pointerEvents", "none")("accessibilityElementsHidden", true)(
      "importantForAccessibility", "no-hide-descendants");

  auto overlay = paragraphView;
  overlay.tag = reserveTagBlocks(1);
  overlay.state = nullptr;
  overlay.props =
      componentDescriptorRegistry->at(paragraphView.componentHandle)
          .cloneProps(PropsParserContext{paragraphView.surfaceId, contextContainer}, nullptr, RawProps(props));
  return overlay;
}

ShadowView drawWordInOverlay(ShadowView overlay, const ShadowView &paragraphView, const LocatedWord &locatedWord) {
  const auto &[word, frame] = locatedWord;

  overlay.layoutMetrics = paragraphView.layoutMetrics;
  overlay.layoutMetrics.frame = frame;
  overlay.layoutMetrics.contentInsets = {};
  overlay.layoutMetrics.borderWidth = {};
  overlay.layoutMetrics.overflowInset = {};

  auto newState = getParagraphState(paragraphView.state);
  auto wordText = sliceAttributedString(newState.attributedString, word.begin, word.end);
  for (auto &fragment : wordText.getFragments()) {
    fragment.textAttributes.alignment = TextAlignment::Left;
    fragment.textAttributes.backgroundColor = {};
  }
  newState.attributedString.getFragments() = std::move(wordText.getFragments());

  if (overlay.state && getParagraphText(overlay.state) == newState.attributedString) {
    return overlay;
  }

  newState.paragraphAttributes = {};
#ifdef ANDROID
  newState.measuredLayout.layoutConstraints = {.minimumSize = frame.size, .maximumSize = frame.size};
#elif REACT_NATIVE_VERSION_MINOR >= 89
  newState.layoutSize = frame.size;
#endif
  overlay.state = createParagraphState(std::move(newState), paragraphView);
  return overlay;
}

} // namespace reanimated
