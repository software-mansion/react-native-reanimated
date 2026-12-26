#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <optional>

namespace reanimated {

struct RemovedView {
  facebook::react::Tag tag;
  std::optional<int> reanimatedId;
};

} // namespace reanimated
