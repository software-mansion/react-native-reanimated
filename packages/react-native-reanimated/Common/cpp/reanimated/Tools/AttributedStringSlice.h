#pragma once

#include <react/renderer/attributedstring/AttributedString.h>

#include <algorithm>
#include <utility>

namespace reanimated {

using namespace facebook::react;

inline AttributedString
sliceAttributedString(const AttributedString &attributedString, const size_t begin, const size_t end) {
  AttributedString slice;
  size_t fragmentBegin = 0;

  for (const auto &fragment : attributedString.getFragments()) {
    const auto fragmentEnd = fragmentBegin + fragment.string.size();
    const auto sliceBegin = std::max(begin, fragmentBegin);
    const auto sliceEnd = std::min(end, fragmentEnd);

    if (sliceBegin < sliceEnd) {
      auto fragmentSlice = fragment;
      fragmentSlice.string = fragment.string.substr(sliceBegin - fragmentBegin, sliceEnd - sliceBegin);
      slice.appendFragment(std::move(fragmentSlice));
    }

    fragmentBegin = fragmentEnd;
  }

  return slice;
}

} // namespace reanimated
