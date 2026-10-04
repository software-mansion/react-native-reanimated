#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace reanimated {

/// A leaf of a layout animation build that plays natively on a view. Its track can have ended.
struct LiveLayoutLeaf {
  uint64_t buildId;
  std::string key;
};

using LiveLayoutLeaves = std::vector<LiveLayoutLeaf>;

} // namespace reanimated
