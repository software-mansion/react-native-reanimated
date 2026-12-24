#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace reanimated {

/// A leaf of a layout animation build that plays natively on a view. Its track can have ended.
struct LiveLayoutLeaf {
  uint64_t buildId;
  std::string key;
  /// How far the origin of the view moved to a new parent on the axis of the leaf since the build.
  double offset = 0;
};

using LiveLayoutLeaves = std::vector<LiveLayoutLeaf>;

} // namespace reanimated
