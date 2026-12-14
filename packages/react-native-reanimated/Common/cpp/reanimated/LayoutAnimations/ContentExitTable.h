#pragma once

#include <reanimated/Compat/ReactNativeGraphics.h>

#include <cstddef>
#include <memory>
#include <optional>
#include <vector>

namespace reanimated {

using namespace facebook::react;

struct ContentExitSample {
  double opacity;
  std::optional<Float> originX;
  std::optional<Float> originY;
  Transform transform;
};

struct ContentExitTableLayout {
  bool hasGeometry;
  bool hasOriginX;
  bool hasOriginY;
  std::size_t intervals;
  double endProgress;
};

// The exiting animation of a child of a moving shared view. The samples before the last one are at equal steps of the
// move. The last sample is at the end of the exit.
class ContentExitTable {
 public:
  static std::shared_ptr<const ContentExitTable> create(std::vector<double> samples, ContentExitTableLayout layout);

  bool hasGeometry() const;
  ContentExitSample at(double progress) const;
  double endProgress() const;

 private:
  ContentExitTable(std::vector<double> samples, ContentExitTableLayout layout);

  std::size_t sampleSize() const;
  std::size_t sampleCount() const;
  bool fitsLayout() const;
  ContentExitSample blend(std::size_t from, std::size_t to, double fraction) const;

  std::vector<double> samples_;
  ContentExitTableLayout layout_;
};

} // namespace reanimated
