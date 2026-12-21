#include <reanimated/TextTransitions/AnimatedText.h>

#include <folly/dynamic.h>

#include <cstring>
#include <ranges>
#include <string>
#include <utility>
#include <vector>

namespace reanimated {

namespace {

AnimatedText parseRuns(const folly::dynamic &runs) {
  AnimatedText animatedText;

  for (const auto &run : runs) {
    if (run.isString()) {
      animatedText.fullText += run.getString();
      continue;
    }

    AnimatedWord word{.id = run["id"].asInt(), .text = run["text"].getString(), .begin = animatedText.fullText.size()};

    animatedText.fullText += word.text;
    animatedText.animatedWords.push_back(std::move(word));
  }

  return animatedText;
}

const folly::dynamic *findRuns(const std::vector<folly::dynamic> &propsVector) {
  for (const auto &props : std::ranges::reverse_view(propsVector)) {
    if (const auto *runs = props.get_ptr(ANIMATED_TEXT_RUNS_PROP)) {
      return runs;
    }
  }
  return nullptr;
}

void collectAnimatedTexts(
    const ShadowNode &parent,
    const PropsMap &propsMap,
    const AnimatedTexts &previous,
    AnimatedTexts &texts) {
  for (const auto &child : parent.getChildren()) {
    if (strcmp(child->getComponentName(), "Text")) {
      continue;
    }

    const auto tag = child->getTag();
    const auto it = propsMap.find(child->getFamilyShared());
    const auto *runs = it == propsMap.end() ? nullptr : findRuns(it->second);
    if (runs && runs->isObject()) {
      auto text = parseRuns((*runs)["current"]);
      if (!text.animatedWords.empty()) {
        texts.emplace(tag, std::move(text));
      }
    } else if (!runs) {
      // A Reanimated commit may update just one of several nested texts.
      if (const auto old = previous.find(tag); old != previous.end()) {
        texts.emplace(tag, old->second);
      }
    }
    collectAnimatedTexts(*child, propsMap, previous, texts);
  }
}

} // namespace

AnimatedParagraphProps::AnimatedParagraphProps(const ParagraphProps &props, AnimatedTexts texts)
    : ParagraphProps(props), texts(std::move(texts)) {}

Props::Shared withAnimatedTexts(const ShadowNode &paragraph, const Props::Shared &newProps, const PropsMap &propsMap) {
  const auto *previous = dynamic_cast<const AnimatedParagraphProps *>(paragraph.getProps().get());
  static const AnimatedTexts empty;
  const auto &previousTexts = previous ? previous->texts : empty;
  AnimatedTexts texts;
  collectAnimatedTexts(paragraph, propsMap, previousTexts, texts);
  if (!newProps && texts == previousTexts) {
    return newProps;
  }
  if (texts.empty() && newProps) {
    return newProps;
  }

  const auto &props = static_cast<const ParagraphProps &>(*(newProps ? newProps : paragraph.getProps()));
  if (texts.empty()) {
    return std::make_shared<ParagraphProps>(props);
  }
  return std::make_shared<AnimatedParagraphProps>(props, std::move(texts));
}

} // namespace reanimated
