#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <react/renderer/attributedstring/AttributedString.h>
#include <react/renderer/attributedstring/ParagraphAttributes.h>
#include <react/renderer/attributedstring/TextAttributes.h>
#include <react/renderer/components/text/ParagraphShadowNode.h>
#include <react/renderer/core/LayoutMetrics.h>
#include <react/renderer/textlayoutmanager/TextLayoutContext.h>
#include <react/renderer/textlayoutmanager/TextLayoutManager.h>

#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace reanimated {

using namespace facebook::react;

struct TextSpan {
  std::shared_ptr<const ShadowNodeFamily> family;
  size_t begin;
  size_t end;
  TextAttributes textAttributes;
};

class ParagraphLayout {
 public:
  ParagraphLayout(
      const ParagraphShadowNode &paragraph,
      const LayoutMetrics &layoutMetrics,
      LayoutDirection parentLayoutDirection);

  const std::string &getText() const;
  const std::vector<TextSpan> &getSpans() const;
  const TextSpan *findSpan(Tag tag) const;
  bool canFindFrames(const TextSpan &span) const;

  std::optional<facebook::react::Rect> findFrame(const TextSpan &span, size_t begin, size_t end);

 private:
  void appendChildren(const ShadowNode &node, const TextAttributes &parentAttributes);
  void measureLines();
  std::optional<LineMeasurement> measureSingleLine(const std::string &text, const TextAttributes &attributes) const;
  Float measurePrefix(size_t lineBegin, size_t end) const;
  bool isCutOff(size_t line, Float right) const;

  std::shared_ptr<const TextLayoutManager> textLayoutManager_;
  ParagraphAttributes paragraphAttributes_;
  TextAttributes textAttributes_;
  TextLayoutContext layoutContext_;
  Float width_;
  bool canFindFrames_{false};
  std::string text_;
  AttributedString attributedString_;
  std::vector<TextSpan> spans_;
  std::optional<LinesMeasurements> lines_;
};

} // namespace reanimated
