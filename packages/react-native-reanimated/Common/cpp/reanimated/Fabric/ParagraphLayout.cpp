#include <reanimated/Fabric/ParagraphLayout.h>
#include <reanimated/Tools/AttributedStringSlice.h>

#include <react/renderer/attributedstring/AttributedStringBox.h>
#include <react/renderer/components/text/ParagraphProps.h>
#include <react/renderer/components/text/RawTextProps.h>
#include <react/renderer/components/text/TextEffectProps.h>
#include <react/renderer/components/text/TextProps.h>
#include <react/renderer/mounting/ShadowView.h>

#include <algorithm>
#include <cmath>
#include <cstring>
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

bool hasRightToLeftText(const std::string &text) {
  return std::ranges::any_of(text, [](unsigned char byte) { return byte >= 0xD7 && byte <= 0xDF; });
}

} // namespace

ParagraphLayout::ParagraphLayout(
    const ParagraphShadowNode &paragraph,
    const LayoutMetrics &layoutMetrics,
    LayoutDirection parentLayoutDirection)
    : textLayoutManager_(paragraph.getStateData().layoutManager.lock()),
      paragraphAttributes_(paragraph.getConcreteProps().paragraphAttributes),
      textAttributes_(TextAttributes::defaultTextAttributes()),
      layoutContext_{.pointScaleFactor = layoutMetrics.pointScaleFactor, .surfaceId = paragraph.getSurfaceId()},
      width_(layoutMetrics.getContentFrame().size.width) {
  textAttributes_.apply(paragraph.getConcreteProps().textAttributes);
  textAttributes_.layoutDirection = LayoutDirection::LeftToRight;
  textAttributes_.fontSizeMultiplier =
      paragraph.getStateData().attributedString.getBaseTextAttributes().fontSizeMultiplier;

  appendChildren(paragraph, textAttributes_);

  const auto isRightToLeft = layoutMetrics.layoutDirection == LayoutDirection::RightToLeft ||
      parentLayoutDirection == LayoutDirection::RightToLeft ||
      textAttributes_.baseWritingDirection == WritingDirection::RightToLeft || hasRightToLeftText(text_);

  const auto hasTextTransform = std::ranges::any_of(attributedString_.getFragments(), [](const auto &fragment) {
    return fragment.textAttributes.textTransform.value_or(TextTransform::None) != TextTransform::None;
  });

  const auto verticalAlignment = paragraphAttributes_.textAlignVertical;
  const auto isVerticallyShifted =
      verticalAlignment == TextAlignmentVertical::Center || verticalAlignment == TextAlignmentVertical::Bottom;

  canFindFrames_ = textLayoutManager_ && !isRightToLeft && !hasTextTransform && !isVerticallyShifted;
}

const std::string &ParagraphLayout::getText() const {
  return text_;
}

const std::vector<TextSpan> &ParagraphLayout::getSpans() const {
  return spans_;
}

const TextSpan *ParagraphLayout::findSpan(Tag tag) const {
  const auto it = std::ranges::find(spans_, tag, [](const auto &span) { return span.family->getTag(); });

  return it == spans_.end() ? nullptr : &*it;
}

bool ParagraphLayout::canFindFrames() const {
  return canFindFrames_;
}

std::optional<facebook::react::Rect> ParagraphLayout::findFrame(const TextSpan &span, size_t begin, size_t end) {
  const auto isInsideTextEffect = !span.textAttributes.textEffects.empty();

  if (!canFindFrames_ || isInsideTextEffect) {
    return std::nullopt;
  }

  measureLines();
  const auto textLine = measureSingleLine(text_.substr(begin, end - begin), span.textAttributes);
  if (lines_->empty() || !textLine) {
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
  if (isCutOff(line, left + textLine->frame.size.width)) {
    return std::nullopt;
  }

  const auto baseline = measuredLine.frame.origin.y + measuredLine.ascender;
  return facebook::react::Rect{
      .origin = {.x = left, .y = baseline - textLine->frame.origin.y - textLine->ascender},
      .size = {.width = std::ceil(textLine->frame.size.width) + 1, .height = std::ceil(textLine->frame.size.height)}};
}

void ParagraphLayout::appendChildren(const ShadowNode &node, const TextAttributes &parentAttributes) {
  for (const auto &child : node.getChildren()) {
    const auto *componentName = child->getComponentName();

    if (!strcmp(componentName, "Text") || !strcmp(componentName, "TextEffect")) {
      auto childAttributes = parentAttributes;
      if (!strcmp(componentName, "TextEffect")) {
        const auto &effect = static_cast<const TextEffectProps &>(*child->getProps());
        childAttributes.textEffects.push_back({.name = effect.effectName, .props = effect.effectProps});
      } else {
        childAttributes.apply(static_cast<const TextProps &>(*child->getProps()).textAttributes);
      }

      const auto begin = text_.size();
      appendChildren(*child, childAttributes);

      spans_.push_back(
          {.family = child->getFamilyShared(),
           .begin = begin,
           .end = text_.size(),
           .textAttributes = std::move(childAttributes)});
      continue;
    }

    AttributedString::Fragment fragment{.textAttributes = parentAttributes};
    if (!strcmp(componentName, "RawText")) {
      fragment.string = static_cast<const RawTextProps &>(*child->getProps()).text;
    } else {
      fragment.string = AttributedString::Fragment::AttachmentCharacter();
      fragment.parentShadowView.layoutMetrics.frame.size = ShadowView(*child).layoutMetrics.frame.size;
    }

    text_ += fragment.string;

    auto &fragments = attributedString_.getFragments();

    if (!fragments.empty() && !fragments.back().isAttachment() && !fragment.isAttachment() &&
        fragments.back().textAttributes == fragment.textAttributes) {
      fragments.back().string += fragment.string;
    } else {
      attributedString_.appendFragment(std::move(fragment));
    }
  }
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

std::optional<LineMeasurement> ParagraphLayout::measureSingleLine(
    const std::string &text,
    const TextAttributes &attributes) const {
  AttributedString string;
  string.appendFragment({.string = text, .textAttributes = attributes});

  const auto lines = textLayoutManager_->measureLines(
      AttributedStringBox{string}, {}, {.width = UNCONSTRAINED_SIZE, .height = UNCONSTRAINED_SIZE});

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

  const auto ellipsis =
      ellipsizeMode == EllipsizeMode::Tail ? measureSingleLine(ELLIPSIS, textAttributes_) : std::nullopt;

  return right + (ellipsis ? ellipsis->frame.size.width : 0) > width_;
}

} // namespace reanimated
