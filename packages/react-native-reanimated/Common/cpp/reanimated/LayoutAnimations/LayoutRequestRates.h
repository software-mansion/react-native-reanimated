#pragma once

#include <reanimated/Compat/ReactNativeRendererCore.h>

#include <array>
#include <cstddef>
#include <cstdint>
#include <unordered_map>

namespace reanimated {

using namespace facebook::react;

/// The layout requests of each view over the last `WindowMs`. A view with `RequestsPerWindow` or more requests in
/// that time plays its layout changes frame-driven.
class LayoutRequestRates {
 public:
  static constexpr size_t RequestsPerWindow = 5;
  static constexpr double WindowMs = 250;

  enum class Route : uint8_t {
    Native,
    /// The first request over the rate after a request under it.
    FrameDrivenFromNow,
    FrameDriven,
  };

  Route record(Tag tag, double timeMs);
  void forget(Tag tag);
  void clear();

 private:
  struct Requests {
    std::array<double, RequestsPerWindow> timesMs{};
    size_t next{0};
    size_t count{0};
    bool isOverRate{false};
  };

  std::unordered_map<Tag, Requests> requests_;
};

} // namespace reanimated
