#include <reanimated/Compat/ReactNativeDebug.h>
#include <reanimated/Compat/ReactNativeView.h>
#include <reanimated/LayoutAnimations/SharedTransitionGeometry.h>

#if REACT_NATIVE_VERSION_MINOR >= 89
#include <react/renderer/components/text/ParagraphShadowNode.h>
#endif

#include <algorithm>
#include <array>
#include <cmath>

namespace reanimated {

namespace {
using css::TransformMatrix3D;

Frame interpolateFrame(const react::Rect &from, const react::Rect &to, double progress);
TransformMatrix3D::MatrixArray resolvedMatrix(const ShadowView &view);
std::array<double, 3> transformOriginInPoints(const ShadowView &view);
double interpolate(double from, double to, double progress);
#if REACT_NATIVE_VERSION_MINOR >= 89
bool isText(const ShadowView &view);
const ParagraphState &paragraphDataOf(const ShadowView &text);
Float fontSizeOf(const TextAttributes &attributes);
Float drawnFontSize(const ShadowView &text);
#endif
} // namespace

SharedTransitionGeometry interpolateSharedTransitionGeometry(
    const ShadowView &start,
    const react::Rect &startFrame,
    const ShadowView &target,
    const double progress,
    const Float baseOpacity) {
  const auto matrix = interpolateSharedTransitionMatrix(resolvedMatrix(start), resolvedMatrix(target), progress);
  const auto startOrigin = transformOriginInPoints(start);
  const auto targetOrigin = transformOriginInPoints(target);
  auto origin = folly::dynamic::array();
  for (size_t i = 0; i < startOrigin.size(); ++i) {
    origin.push_back(interpolate(startOrigin[i], targetOrigin[i], progress));
  }
  folly::dynamic props =
      folly::dynamic::object("transform", folly::dynamic::array(folly::dynamic::object("matrix", matrix.toDynamic())))(
          "transformOrigin", std::move(origin));
  const auto startOpacity = getViewProps(start).opacity;
  const auto targetOpacity = getViewProps(target).opacity;
  if (startOpacity != targetOpacity || baseOpacity != targetOpacity) {
    props["opacity"] = std::clamp(interpolate(startOpacity, targetOpacity, progress), 0.0, 1.0);
  }
  return {.frame = interpolateFrame(startFrame, target.layoutMetrics.frame, progress), .props = std::move(props)};
}

void keepFrameAt(react::Rect &start, const react::Rect &previousEnd, const react::Rect &end, const double progress) {
  start.origin.x += startChangeAt(progress, end.origin.x - previousEnd.origin.x);
  start.origin.y += startChangeAt(progress, end.origin.y - previousEnd.origin.y);
  start.size.width += startChangeAt(progress, end.size.width - previousEnd.size.width);
  start.size.height += startChangeAt(progress, end.size.height - previousEnd.size.height);
}

double startChangeAt(const double progress, const double endChange) {
  react_native_assert(progress < 1 && "No start keeps the value at the end of the progress");
  return -endChange * progress / (1 - progress);
}

TransformMatrix3D interpolateSharedTransitionMatrix(
    const TransformMatrix3D::MatrixArray &start,
    const TransformMatrix3D::MatrixArray &target,
    const double progress) {
  if (progress == 0) {
    return TransformMatrix3D(start);
  }
  if (progress == 1 || start == target) {
    return TransformMatrix3D(target);
  }
  const auto from = TransformMatrix3D(start).decompose();
  const auto to = TransformMatrix3D(target).decompose();
  // A singular matrix, for example a scale of 0, has no decomposition.
  if (!from || !to) {
    TransformMatrix3D::MatrixArray cells{};
    for (size_t i = 0; i < cells.size(); ++i) {
      cells[i] = interpolate(start[i], target[i], progress);
    }
    return TransformMatrix3D(cells);
  }
  return TransformMatrix3D::recompose(from->interpolate(progress, *to));
}

#if REACT_NATIVE_VERSION_MINOR >= 89
std::optional<Float> textFontSizeAt(const ShadowView &start, const ShadowView &target, const double progress) {
  if (!isText(target)) {
    return std::nullopt;
  }
  const auto startFontSize = drawnFontSize(isText(start) ? start : target);
  const auto targetFontSize = fontSizeOf(std::static_pointer_cast<const ParagraphProps>(target.props)->textAttributes);
  return interpolate(startFontSize, targetFontSize, progress);
}

std::optional<double> sizeProgress(const ShadowView &start, const ShadowView &target, const Frame &frame) {
  const auto &from = start.layoutMetrics.frame.size;
  const auto &to = target.layoutMetrics.frame.size;
  const bool byWidth =
      frame.width && (!frame.height || std::abs(to.width - from.width) >= std::abs(to.height - from.height));
  const auto current = byWidth ? frame.width : frame.height;
  const auto startSize = byWidth ? from.width : from.height;
  const auto change = (byWidth ? to.width : to.height) - startSize;
  if (!current || std::abs(change) < 0.5 / target.layoutMetrics.pointScaleFactor) {
    return std::nullopt;
  }
  return (*current - startSize) / change;
}

State::Shared textStateWithFontSize(const ShadowView &text, const Float fontSize) {
  if (!isText(text)) {
    return nullptr;
  }
  const auto ownFontSize = drawnFontSize(text);
  if (ownFontSize <= 0 || !std::isfinite(fontSize) || fontSize <= 0 || fontSize == ownFontSize) {
    return nullptr;
  }
  const auto scale = fontSize / ownFontSize;
  const auto scaleSizes = [scale](TextAttributes &attributes) {
    attributes.fontSize *= scale;
    attributes.lineHeight *= scale;
    attributes.letterSpacing *= scale;
  };
  const auto &state = static_cast<const ParagraphShadowNode::ConcreteState &>(*text.state);
  auto data = state.getData();
  auto baseAttributes = data.attributedString.getBaseTextAttributes();
  scaleSizes(baseAttributes);
  data.attributedString.setBaseTextAttributes(baseAttributes);
  for (auto &fragment : data.attributedString.getFragments()) {
    scaleSizes(fragment.textAttributes);
  }
#ifdef ANDROID
  // With prepared text layouts, Android draws the prepared layout of the state, not its attributed string.
  if (const auto textLayoutManager = data.layoutManager.lock();
      textLayoutManager && data.measuredLayout.preparedTextLayout) {
    auto constraints = data.measuredLayout.layoutConstraints;
    constraints.minimumSize.width *= scale;
    constraints.minimumSize.height *= scale;
    constraints.maximumSize.width *= scale;
    constraints.maximumSize.height *= scale;
    const TextLayoutContext context{
        .pointScaleFactor = data.measuredLayout.pointScaleFactor, .surfaceId = text.surfaceId};
    data.measuredLayout.preparedTextLayout =
        TextLayoutManagerExtended(*textLayoutManager)
            .prepareLayout(data.attributedString, data.paragraphAttributes, context, constraints);
  }
#else
  // iOS lays the text out in this size, so it keeps its line breaks.
  data.layoutSize.width *= scale;
  data.layoutSize.height *= scale;
#endif
  return std::make_shared<const ParagraphShadowNode::ConcreteState>(
      std::make_shared<const ParagraphState>(std::move(data)), state);
}

bool haveSameRuns(const ShadowView &start, const ShadowView &target) {
  if (!isText(start) || !isText(target)) {
    return false;
  }
  const auto &startFragments = paragraphDataOf(start).attributedString.getFragments();
  const auto &targetFragments = paragraphDataOf(target).attributedString.getFragments();
  return std::ranges::equal(
      startFragments, targetFragments, {}, &AttributedString::Fragment::string, &AttributedString::Fragment::string);
}

std::optional<double> fontSizeProgress(const ShadowView &start, const ShadowView &target, const Float fontSize) {
  const auto startFontSize = drawnFontSize(start);
  const auto change = drawnFontSize(target) - startFontSize;
  if (change == 0) {
    return std::nullopt;
  }
  return (fontSize - startFontSize) / change;
}

State::Shared textStateBetween(const ShadowView &start, const ShadowView &target, const double progress) {
  const auto &startData = paragraphDataOf(start);
  const auto &targetState = static_cast<const ParagraphShadowNode::ConcreteState &>(*target.state);
  auto data = targetState.getData();
  // A size that one of the states does not set or bound keeps the one of the target.
  const auto interpolateIfFinite = [progress](const Float from, Float &to) {
    if (std::isfinite(from) && std::isfinite(to)) {
      to = interpolate(from, to, progress);
    }
  };
  bool fontSizesArePositive = true;
  const auto interpolateSizes = [&](TextAttributes &attributes, const TextAttributes &from) {
    attributes.fontSize = interpolate(fontSizeOf(from), fontSizeOf(attributes), progress);
    fontSizesArePositive = fontSizesArePositive && std::isfinite(attributes.fontSize) && attributes.fontSize > 0;
    interpolateIfFinite(from.lineHeight, attributes.lineHeight);
    interpolateIfFinite(from.letterSpacing, attributes.letterSpacing);
  };
  const auto interpolateSize = [&interpolateIfFinite](const facebook::react::Size &from, facebook::react::Size &to) {
    interpolateIfFinite(from.width, to.width);
    interpolateIfFinite(from.height, to.height);
  };
  auto baseAttributes = data.attributedString.getBaseTextAttributes();
  interpolateSizes(baseAttributes, startData.attributedString.getBaseTextAttributes());
  data.attributedString.setBaseTextAttributes(baseAttributes);
  auto &fragments = data.attributedString.getFragments();
  const auto &startFragments = startData.attributedString.getFragments();
  for (size_t i = 0; i < fragments.size(); ++i) {
    interpolateSizes(fragments[i].textAttributes, startFragments[i].textAttributes);
  }
  if (!fontSizesArePositive || data.attributedString == targetState.getData().attributedString) {
    return nullptr;
  }
#ifdef ANDROID
  // With prepared text layouts, Android draws the prepared layout of the state, not its attributed string.
  if (const auto textLayoutManager = data.layoutManager.lock();
      textLayoutManager && data.measuredLayout.preparedTextLayout) {
    const auto &from = startData.measuredLayout.layoutConstraints;
    auto constraints = data.measuredLayout.layoutConstraints;
    interpolateSize(from.minimumSize, constraints.minimumSize);
    interpolateSize(from.maximumSize, constraints.maximumSize);
    const TextLayoutContext context{
        .pointScaleFactor = data.measuredLayout.pointScaleFactor, .surfaceId = target.surfaceId};
    data.measuredLayout.preparedTextLayout =
        TextLayoutManagerExtended(*textLayoutManager)
            .prepareLayout(data.attributedString, data.paragraphAttributes, context, constraints);
  }
#else
  interpolateSize(startData.layoutSize, data.layoutSize);
#endif
  return std::make_shared<const ParagraphShadowNode::ConcreteState>(
      std::make_shared<const ParagraphState>(std::move(data)), targetState);
}
#endif

namespace {
Frame interpolateFrame(const react::Rect &from, const react::Rect &to, const double progress) {
  return {
      interpolate(from.origin.x, to.origin.x, progress),
      interpolate(from.origin.y, to.origin.y, progress),
      std::max(interpolate(from.size.width, to.size.width, progress), 0.0),
      std::max(interpolate(from.size.height, to.size.height, progress), 0.0)};
}

// Resolving the operations against the frame turns percent translates into points. The platform applies the
// transform origin.
TransformMatrix3D::MatrixArray resolvedMatrix(const ShadowView &view) {
  const auto transform =
      BaseViewProps::resolveTransform(view.layoutMetrics.frame.size, getViewProps(view).transform, TransformOrigin{});
  TransformMatrix3D::MatrixArray cells{};
  std::ranges::copy(transform.matrix, cells.begin());
  return cells;
}

// An unset transform origin is the center of the view, as in CSS.
std::array<double, 3> transformOriginInPoints(const ShadowView &view) {
  const auto &origin = getViewProps(view).transformOrigin;
  const auto &size = view.layoutMetrics.frame.size;
  const auto inPoints = [](const ValueUnit &value, const double length) -> double {
    if (value.unit == UnitType::Percent) {
      return length * value.value / 100;
    }
    if (value.unit == UnitType::Undefined) {
      return length * 0.5;
    }
    return value.value;
  };
  return {inPoints(origin.xy[0], size.width), inPoints(origin.xy[1], size.height), origin.z};
}

double interpolate(const double from, const double to, const double progress) {
  return from + progress * (to - from);
}

#if REACT_NATIVE_VERSION_MINOR >= 89
bool isText(const ShadowView &view) {
  return view.componentHandle == ParagraphShadowNode::Handle() && view.state;
}

Float fontSizeOf(const TextAttributes &attributes) {
  return std::isnan(attributes.fontSize) ? TextAttributes::defaultTextAttributes().fontSize : attributes.fontSize;
}

const ParagraphState &paragraphDataOf(const ShadowView &text) {
  return static_cast<const ParagraphShadowNode::ConcreteState &>(*text.state).getData();
}

Float drawnFontSize(const ShadowView &text) {
  return fontSizeOf(paragraphDataOf(text).attributedString.getBaseTextAttributes());
}
#endif
} // namespace

} // namespace reanimated
