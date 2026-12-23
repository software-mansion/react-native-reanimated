#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <atomic>
#include <limits>

namespace reanimated {

using namespace facebook::react;

// Reserves `count` blocks of 10 tags and returns the highest tag, which ends in 7.
// React gives even tags to views and tags that end in 1 to surfaces.
inline Tag reserveTagBlocks(const Tag count) {
  static std::atomic<Tag> nextTag{std::numeric_limits<Tag>::max()};
  return nextTag.fetch_sub(count * 10);
}

} // namespace reanimated
