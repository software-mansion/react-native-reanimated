#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>
#include <reanimated/Fabric/ShadowTreeCloner.h>

#include <react/renderer/components/text/ParagraphProps.h>

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace reanimated {

using namespace facebook::react;

inline constexpr auto ANIMATED_TEXT_RUNS_PROP = "reanimatedTextRuns";

struct AnimatedWord {
  int64_t id;
  std::string text;
  size_t begin;

  bool operator==(const AnimatedWord &other) const = default;
};

struct AnimatedText {
  std::string fullText;
  std::vector<AnimatedWord> animatedWords;

  bool operator==(const AnimatedText &other) const = default;
};

using AnimatedTexts = std::unordered_map<Tag, AnimatedText>;

// Keep the runs on the paragraph that Fabric passes to pullTransaction, even when only the word IDs change.
struct AnimatedParagraphProps final : ParagraphProps {
  AnimatedParagraphProps(const ParagraphProps &props, AnimatedTexts texts);

  const AnimatedTexts texts;
};

Props::Shared withAnimatedTexts(const ShadowNode &paragraph, const Props::Shared &newProps, const PropsMap &propsMap);

} // namespace reanimated
