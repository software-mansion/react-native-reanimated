#include <reanimated/TextTransitions/AttributedStringSlice.h>
#include <reanimated/TextTransitions/ParagraphLayout.h>

#include <react/renderer/attributedstring/AttributedStringBox.h>

#include <algorithm>
#include <cmath>
#include <memory>
#include <optional>
#include <ranges>
#include <string>
#include <utility>
#include <vector>

namespace reanimated {

namespace {

constexpr Float UNCONSTRAINED_SIZE = 100000;
constexpr auto ELLIPSIS = "…";

Float getDrawnWidth([[maybe_unused]] const ParagraphState &state, const LayoutMetrics &layoutMetrics) {
#if defined(__APPLE__) && REACT_NATIVE_VERSION_MINOR >= 89
  return state.layoutSize.width;
#else
  return layoutMetrics.getContentFrame().size.width;
#endif
}

bool hasRightToLeftText(const std::string &text) {
  return std::ranges::any_of(text, [](unsigned char byte) { return byte >= 0xD7 && byte <= 0xDF; });
}

} // namespace

ParagraphLayout::ParagraphLayout(
    const ParagraphState &state,
    const ParagraphAttributes &paragraphAttributes,
    const LayoutMetrics &layoutMetrics,
    SurfaceId surfaceId)
    : textLayoutManager_(state.layoutManager.lock()),
      paragraphAttributes_(paragraphAttributes),
      attributedString_(state.attributedString),
      textAttributes_(attributedString_.getBaseTextAttributes()),
      layoutContext_{.pointScaleFactor = layoutMetrics.pointScaleFactor, .surfaceId = surfaceId},
      width_(getDrawnWidth(state, layoutMetrics)) {
  const auto isRightToLeft = layoutMetrics.layoutDirection == LayoutDirection::RightToLeft ||
      textAttributes_.layoutDirection == LayoutDirection::RightToLeft ||
      textAttributes_.baseWritingDirection == WritingDirection::RightToLeft ||
      hasRightToLeftText(attributedString_.getString());

  const auto hasTextTransform = std::ranges::any_of(attributedString_.getFragments(), [](const auto &fragment) {
    return fragment.textAttributes.textTransform.value_or(TextTransform::None) != TextTransform::None;
  });

  const auto verticalAlignment = paragraphAttributes_.textAlignVertical;
  const auto isVerticallyShifted =
      verticalAlignment == TextAlignmentVertical::Center || verticalAlignment == TextAlignmentVertical::Bottom;

  canFindFrames_ = textLayoutManager_ && !isRightToLeft && !hasTextTransform && !isVerticallyShifted;
}

std::optional<facebook::react::Rect> ParagraphLayout::findFrame(size_t begin, size_t end) {
  const auto word = sliceAttributedString(attributedString_, begin, end);
  const auto isInsideTextEffect = std::ranges::any_of(
      word.getFragments(), [](const auto &fragment) { return !fragment.textAttributes.textEffects.empty(); });

  if (!canFindFrames_ || isInsideTextEffect) {
    return std::nullopt;
  }

  measureLines();
  const auto wordLine = measureSingleLine(word);
  if (lines_->empty() || !wordLine) {
    return std::nullopt;
  }

  size_t line = 0;
  size_t lineBegin = 0;
  while (line + 1 < lines_->size() && begin >= lineBegin + (*lines_)[line].text.size()) {
    lineBegin += (*lines_)[line].text.size();
    line++;
  }

  const auto &measuredLine = (*lines_)[line];
  const auto isWrapped = end > lineBegin + measuredLine.text.size();

  const auto isStretched = textAttributes_.alignment == TextAlignment::Justified && line + 1 < lines_->size() &&
      !measuredLine.text.ends_with('\n');

  if (isWrapped || isStretched) {
    return std::nullopt;
  }

  const auto left = measuredLine.frame.origin.x + measurePrefix(lineBegin, begin);
  if (isCutOff(line, left + wordLine->frame.size.width)) {
    return std::nullopt;
  }

  const auto baseline = measuredLine.frame.origin.y + measuredLine.ascender;
  return facebook::react::Rect{
      .origin = {.x = left, .y = baseline - wordLine->frame.origin.y - wordLine->ascender},
      .size = {.width = std::ceil(wordLine->frame.size.width) + 1, .height = std::ceil(wordLine->frame.size.height)}};
}

void ParagraphLayout::measureLines() {
  if (lines_) {
    return;
  }

  auto unlimitedAttributes = paragraphAttributes_;
  unlimitedAttributes.maximumNumberOfLines = 0;

  lines_ = textLayoutManager_->measureLines(
      AttributedStringBox{attributedString_}, unlimitedAttributes, {.width = width_, .height = UNCONSTRAINED_SIZE});
}

std::optional<LineMeasurement> ParagraphLayout::measureSingleLine(const AttributedString &text) const {
  const auto lines = textLayoutManager_->measureLines(
      AttributedStringBox{text}, {}, {.width = UNCONSTRAINED_SIZE, .height = UNCONSTRAINED_SIZE});

  return lines.empty() ? std::nullopt : std::optional(lines.front());
}

Float ParagraphLayout::measurePrefix(size_t lineBegin, size_t end) const {
  if (end <= lineBegin) {
    return 0;
  }

  auto prefix = sliceAttributedString(attributedString_, lineBegin, end);
  for (auto &fragment : prefix.getFragments()) {
    fragment.textAttributes.alignment = TextAlignment::Left;
  }

  prefix.appendFragment(
      {.string = AttributedString::Fragment::AttachmentCharacter(),
       .textAttributes = prefix.getFragments().back().textAttributes});

  const auto attachments = textLayoutManager_->measure(AttributedStringBox{prefix}, {}, layoutContext_, {}).attachments;
  return attachments.empty() ? 0 : attachments.back().frame.origin.x;
}

bool ParagraphLayout::isCutOff(size_t line, Float right) const {
  const auto maximumNumberOfLines = static_cast<size_t>(std::max(paragraphAttributes_.maximumNumberOfLines, 0));

  if (maximumNumberOfLines == 0 || lines_->size() <= maximumNumberOfLines) {
    return false;
  }

  if (paragraphAttributes_.adjustsFontSizeToFit) {
    return true;
  }

  if (line + 1 < maximumNumberOfLines) {
    return false;
  }

  const auto alignment = textAttributes_.alignment.value_or(TextAlignment::Natural);
  const auto startsAtLeft =
      alignment == TextAlignment::Natural || alignment == TextAlignment::Left || alignment == TextAlignment::Justified;

  const auto ellipsizeMode = paragraphAttributes_.ellipsizeMode;
  const auto keepsBeginning = ellipsizeMode != EllipsizeMode::Head && ellipsizeMode != EllipsizeMode::Middle;

  if (line >= maximumNumberOfLines || !startsAtLeft || !keepsBeginning) {
    return true;
  }

  if (ellipsizeMode != EllipsizeMode::Tail) {
    return right > width_;
  }

  AttributedString ellipsisText;
  ellipsisText.appendFragment({.string = ELLIPSIS, .textAttributes = textAttributes_});
  const auto ellipsis = measureSingleLine(ellipsisText);

  return right + (ellipsis ? ellipsis->frame.size.width : 0) > width_;
}

} // namespace reanimated
