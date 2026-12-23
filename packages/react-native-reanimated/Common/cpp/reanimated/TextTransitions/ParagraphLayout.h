#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <react/renderer/attributedstring/AttributedString.h>
#include <react/renderer/attributedstring/ParagraphAttributes.h>
#include <react/renderer/components/text/ParagraphState.h>
#include <react/renderer/core/LayoutMetrics.h>
#include <react/renderer/textlayoutmanager/TextLayoutContext.h>
#include <react/renderer/textlayoutmanager/TextLayoutManager.h>

#include <memory>
#include <optional>

namespace reanimated {

using namespace facebook::react;

class ParagraphLayout {
 public:
  ParagraphLayout(
      const ParagraphState &state,
      const ParagraphAttributes &paragraphAttributes,
      const LayoutMetrics &layoutMetrics,
      SurfaceId surfaceId);

  std::optional<facebook::react::Rect> findFrame(size_t begin, size_t end);

 private:
  void measureLines();
  std::optional<LineMeasurement> measureSingleLine(const AttributedString &text) const;
  Float measurePrefix(size_t lineBegin, size_t end) const;
  bool isCutOff(size_t line, Float right) const;

  std::shared_ptr<const TextLayoutManager> textLayoutManager_;
  ParagraphAttributes paragraphAttributes_;
  AttributedString attributedString_;
  TextAttributes textAttributes_;
  TextLayoutContext layoutContext_;
  Float width_;
  bool canFindFrames_{false};
  std::optional<LinesMeasurements> lines_;
};

} // namespace reanimated
