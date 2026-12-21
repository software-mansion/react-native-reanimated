#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <react/renderer/attributedstring/AttributedString.h>
#include <react/renderer/mounting/ShadowView.h>

#include <cstddef>
#include <cstdint>
#include <utility>
#include <vector>

namespace reanimated {

using namespace facebook::react;

// The tag of the Text that contains the word, and the id that JS gave to the word.
using WordKey = std::pair<Tag, int64_t>;

struct WordInParagraph {
  WordKey key;
  size_t begin;
  size_t end;
};

struct LocatedWord {
  WordInParagraph word;
  facebook::react::Rect frame;
};

const AttributedString &getParagraphText(const State::Shared &state);

// Returns only the words that can have an overlay. Frames are relative to the parent of the paragraph.
std::vector<LocatedWord> locateWords(const std::vector<WordInParagraph> &words, const ShadowView &paragraphView);

AttributedString hideWords(const AttributedString &reactText, const std::vector<LocatedWord> &words);
State::Shared createStateWithText(const ShadowView &paragraphView, const AttributedString &newText);

ShadowView createOverlay(const ShadowView &paragraphView, const ContextContainer &contextContainer);
ShadowView drawWordInOverlay(ShadowView overlay, const ShadowView &paragraphView, const LocatedWord &locatedWord);

} // namespace reanimated
