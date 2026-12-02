#include <reanimated/LayoutAnimations/ContentExitTable.h>

#include <algorithm>
#include <cmath>
#include <utility>

namespace reanimated {

namespace {
constexpr std::size_t kOpacity = 0;
constexpr std::size_t kOriginX = 1;
constexpr std::size_t kOriginY = 2;
constexpr std::size_t kMatrix = 3;
constexpr std::size_t kMatrixSize = 16;
constexpr std::size_t kGeometrySampleSize = kMatrix + kMatrixSize;
} // namespace

std::shared_ptr<const ContentExitTable> ContentExitTable::create(
    std::vector<double> samples,
    const ContentExitTableLayout layout) {
  auto table = std::shared_ptr<const ContentExitTable>(new ContentExitTable(std::move(samples), layout));
  return table->fitsLayout() ? table : nullptr;
}

ContentExitTable::ContentExitTable(std::vector<double> samples, const ContentExitTableLayout layout)
    : samples_(std::move(samples)), layout_(layout) {}

ContentExitSample ContentExitTable::at(const double progress) const {
  const auto lastIndex = sampleCount() - 1;
  const auto clampedProgress = std::isfinite(progress) ? std::max(progress, 0.0) : 0.0;
  if (clampedProgress >= layout_.endProgress) {
    return blend(lastIndex, lastIndex, 0);
  }
  const auto intervals = static_cast<double>(layout_.intervals);
  const auto position = clampedProgress * intervals;
  const auto index = std::min(static_cast<std::size_t>(position), lastIndex - 1);
  if (index + 1 < lastIndex) {
    return blend(index, index + 1, position - static_cast<double>(index));
  }
  const auto start = static_cast<double>(index) / intervals;
  return blend(index, lastIndex, std::clamp((clampedProgress - start) / (layout_.endProgress - start), 0.0, 1.0));
}

bool ContentExitTable::hasGeometry() const {
  return layout_.hasGeometry;
}

double ContentExitTable::endProgress() const {
  return layout_.endProgress;
}

bool ContentExitTable::fitsLayout() const {
  const auto end = layout_.endProgress;
  return layout_.intervals > 0 && samples_.size() % sampleSize() == 0 && sampleCount() >= 2 &&
      std::ranges::all_of(samples_, [](const double value) { return std::isfinite(value); }) && std::isfinite(end) &&
      end >= 0 && end <= 1;
}

std::size_t ContentExitTable::sampleCount() const {
  return samples_.size() / sampleSize();
}

std::size_t ContentExitTable::sampleSize() const {
  return layout_.hasGeometry ? kGeometrySampleSize : 1;
}

ContentExitSample ContentExitTable::blend(const std::size_t from, const std::size_t to, const double fraction) const {
  const auto *fromSample = &samples_[from * sampleSize()];
  const auto *toSample = &samples_[to * sampleSize()];
  const auto value = [&](const std::size_t offset) {
    return fromSample[offset] + fraction * (toSample[offset] - fromSample[offset]);
  };
  ContentExitSample sample{.opacity = value(kOpacity), .originX = {}, .originY = {}, .transform = {}};
  if (!layout_.hasGeometry) {
    return sample;
  }
  if (layout_.hasOriginX) {
    sample.originX = static_cast<Float>(value(kOriginX));
  }
  if (layout_.hasOriginY) {
    sample.originY = static_cast<Float>(value(kOriginY));
  }
  for (std::size_t i = 0; i < kMatrixSize; i++) {
    sample.transform.matrix[i] = static_cast<Float>(value(kMatrix + i));
  }
  return sample;
}

} // namespace reanimated
