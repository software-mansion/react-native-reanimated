#include <reanimated/CSS/InterpolatorRegistry.h>
#include <reanimated/Tools/FeatureFlags.h>

#include <reanimated/CSS/common/values/CSSAngle.h>
#include <reanimated/CSS/common/values/CSSBoolean.h>
#include <reanimated/CSS/common/values/CSSColor.h>
#include <reanimated/CSS/common/values/CSSDiscreteArray.h>
#include <reanimated/CSS/common/values/CSSKeyword.h>
#include <reanimated/CSS/common/values/CSSLength.h>
#include <reanimated/CSS/common/values/CSSNumber.h>
#include <reanimated/CSS/common/values/CSSPlatformColor.h>
#include <reanimated/CSS/common/values/CSSURLImage.h>
#include <reanimated/CSS/common/values/CSSValue.h>

#include <reanimated/CSS/common/transforms/TransformMatrix2D.h>
#include <reanimated/CSS/common/values/complex/CSSBoxShadow.h>
#include <reanimated/CSS/common/values/complex/CSSGradient.h>

#include <reanimated/CSS/svg/values/CSSLengthArray.h>
#include <reanimated/CSS/svg/values/SVGBrush.h>
#include <reanimated/CSS/svg/values/SVGPath.h>
#include <reanimated/CSS/svg/values/SVGPlatformBrush.h>
#include <reanimated/CSS/svg/values/SVGStops.h>
#include <reanimated/CSS/svg/values/SVGStrokeDashArray.h>

#include <reanimated/CSS/interpolation/InterpolatorFactory.h>

#include <reanimated/CSS/interpolation/transforms/operations/matrix.h>
#include <reanimated/CSS/interpolation/transforms/operations/perspective.h>
#include <reanimated/CSS/interpolation/transforms/operations/rotate.h>
#include <reanimated/CSS/interpolation/transforms/operations/scale.h>
#include <reanimated/CSS/interpolation/transforms/operations/skew.h>
#include <reanimated/CSS/interpolation/transforms/operations/translate.h>

#include <reanimated/CSS/interpolation/filters/operations/blur.h>
#include <reanimated/CSS/interpolation/filters/operations/brightness.h>
#include <reanimated/CSS/interpolation/filters/operations/contrast.h>
#include <reanimated/CSS/interpolation/filters/operations/dropShadow.h>
#include <reanimated/CSS/interpolation/filters/operations/grayscale.h>
#include <reanimated/CSS/interpolation/filters/operations/hueRotate.h>
#include <reanimated/CSS/interpolation/filters/operations/invert.h>
#include <reanimated/CSS/interpolation/filters/operations/opacity.h>
#include <reanimated/CSS/interpolation/filters/operations/saturate.h>
#include <reanimated/CSS/interpolation/filters/operations/sepia.h>

#include <limits>
#include <string>
#include <unordered_map>
#include <vector>

namespace reanimated::css {

namespace {

using ComponentInterpolatorsMap = std::unordered_map<std::string, InterpolatorFactoriesRecord>;

// Private implementation details
const std::array<uint8_t, 4> BLACK = {0, 0, 0, 255};
const std::array<uint8_t, 4> TRANSPARENT = {0, 0, 0, 0};

InterpolatorFactoriesRecord mergeInterpolators(const std::vector<InterpolatorFactoriesRecord> &maps) {
  InterpolatorFactoriesRecord result;
  for (const auto &map : maps) {
    result.insert(map.begin(), map.end());
  }
  return result;
}

// ==========================
// React Native Interpolators
// ==========================

const InterpolatorFactoriesRecord STYLE_INTERPOLATORS = {
    // Flexbox
    {"alignContent", value<CSSKeyword>("flex-start")},
    {"alignItems", value<CSSKeyword>("stretch")},
    {"alignSelf", value<CSSKeyword>("auto")},
    {"aspectRatio", value<CSSDouble, CSSKeyword>("auto")},
    {"borderBlockEndWidth", value<CSSDouble>(0)},
    {"borderBlockStartWidth", value<CSSDouble>(0)},
    {"borderBlockWidth", value<CSSDouble>(0)},
    {"borderBottomWidth", value<CSSDouble>(0)},
    {"borderEndWidth", value<CSSDouble>(0)},
    {"borderInlineEndWidth", value<CSSDouble>(0)},
    {"borderInlineStartWidth", value<CSSDouble>(0)},
    {"borderInlineWidth", value<CSSDouble>(0)},
    {"borderLeftWidth", value<CSSDouble>(0)},
    {"borderRightWidth", value<CSSDouble>(0)},
    {"borderStartWidth", value<CSSDouble>(0)},
    {"borderTopWidth", value<CSSDouble>(0)},
    {"borderWidth", value<CSSDouble>(0)},
    {"bottom", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "height"})},
    {"boxSizing", value<CSSKeyword>("border-box")},
    {"display", value<CSSDisplay>("flex")},
    {"end", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"flex", value<CSSDouble>(0)},
    {"flexBasis", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"flexDirection", value<CSSKeyword>("column")},
    {"rowGap", value<CSSLength>(0, {RelativeTo::Self, "height"})},
    {"columnGap", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"flexGrow", value<CSSDouble>(0)},
    {"flexShrink", value<CSSDouble>(0)},
    {"flexWrap", value<CSSKeyword>("no-wrap")},
    {"height", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "height"})},
    {"justifyContent", value<CSSKeyword>("flex-start")},
    {"left", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"margin", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginBottom", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginEnd", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginHorizontal", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginLeft", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginRight", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginStart", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginTop", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"marginVertical", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"maxHeight", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "height"})},
    {"maxWidth", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"minHeight", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "height"})},
    {"minWidth", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"overflow", value<CSSKeyword>("visible")},
    {"padding", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingBottom", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingEnd", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingHorizontal", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingLeft", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingRight", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingStart", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingTop", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"paddingVertical", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
    {"position", value<CSSKeyword>("relative")},
    {"right", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"start", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"top", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "height"})},
    {"width", value<CSSLength, CSSKeyword>("auto", {RelativeTo::Parent, "width"})},
    {"zIndex", value<CSSInteger>(0)},
    {"direction", value<CSSKeyword>("inherit")},

    // Shadow (iOS)
    {"shadowColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"shadowOffset", record({{"width", value<CSSDouble>(0)}, {"height", value<CSSDouble>(0)}})},
    {"shadowRadius", value<CSSDouble>(0)},
    {"shadowOpacity", value<CSSDouble>(1)},

    // Transforms
    {"transformOrigin",
     array(
         {value<CSSLength>("50%", {RelativeTo::Self, "width"}),
          value<CSSLength>("50%", {RelativeTo::Self, "height"}),
          value<CSSDouble>(0)})},
    {"transform",
     transforms(
         {{"perspective", transformOp<PerspectiveOperation>(std::numeric_limits<double>::infinity())},
          {"rotate", transformOp<RotateOperation>("0deg")},
          {"rotateX", transformOp<RotateXOperation>("0deg")},
          {"rotateY", transformOp<RotateYOperation>("0deg")},
          {"rotateZ", transformOp<RotateZOperation>("0deg")},
          {"scale", transformOp<ScaleOperation>(1)},
          {"scaleX", transformOp<ScaleXOperation>(1)},
          {"scaleY", transformOp<ScaleYOperation>(1)},
          {"translateX", transformOp<TranslateXOperation>(0, {RelativeTo::Self, "width"})},
          {"translateY", transformOp<TranslateYOperation>(0, {RelativeTo::Self, "height"})},
          {"skewX", transformOp<SkewXOperation>("0deg")},
          {"skewY", transformOp<SkewYOperation>("0deg")},
          {"matrix", transformOp<MatrixOperation>(TransformMatrix2D())}})},

    // Filters
    {"filter",
     filters(
         {{"blur", filterOp<BlurOperation>(0)},
          {"brightness", filterOp<BrightnessOperation>(1)},
          {"contrast", filterOp<ContrastOperation>(1)},
          {"dropShadow", filterOp<DropShadowOperation>(CSSDropShadow())},
          {"grayscale", filterOp<GrayscaleOperation>(0)},
          {"hueRotate", filterOp<HueRotateOperation>(0)},
          {"invert", filterOp<InvertOperation>(0)},
          {"opacity", filterOp<OpacityOperation>(1)},
          {"saturate", filterOp<SaturateOperation>(1)},
          {"sepia", filterOp<SepiaOperation>(0)}})},

    // View
    {"backfaceVisibility", value<CSSKeyword>("visible")},
    {"backgroundColor", value<CSSColor, CSSPlatformColor>(TRANSPARENT)},
    {"backgroundImage", array({value<CSSGradient, CSSURLImage>(CSSGradient())})},
    {"experimental_backgroundImage", array({value<CSSGradient, CSSURLImage>(CSSGradient())})},
    {"borderBlockColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderBlockEndColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderBlockStartColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderBottomColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderBottomEndRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderBottomLeftRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderBottomRightRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderBottomStartRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderCurve", value<CSSKeyword>("circular")},
    {"borderEndColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderEndEndRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderEndStartRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderInlineColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderInlineEndColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderInlineStartColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderLeftColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderRightColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderStartColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderStartEndRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderStartStartRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderStyle", value<CSSKeyword>("solid")},
    {"borderTopColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"borderTopEndRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderTopLeftRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderTopRightRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"borderTopStartRadius", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"outlineColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"outlineOffset", value<CSSDouble>(0)},
    {"outlineStyle", value<CSSKeyword>("solid")},
    {"outlineWidth", value<CSSDouble>(0)},
    {"opacity", value<CSSDouble>(1)},
    {"elevation", value<CSSDouble>(0)},
    {"pointerEvents", value<CSSKeyword>("auto")},
    {"isolation", value<CSSKeyword>("auto")},
    {"cursor", value<CSSKeyword>("auto")},
    {"boxShadow", array({value<CSSBoxShadow>(CSSBoxShadow())})},
    {"mixBlendMode", value<CSSKeyword>("normal")},

    // Text
    {"color", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"fontFamily", value<CSSKeyword>("inherit")},
    {"fontSize", value<CSSTextDouble>(14)},
    {"fontStyle", value<CSSKeyword>("normal")},
    {"fontWeight", value<CSSKeyword>("normal")},
    {"letterSpacing", value<CSSTextDouble>(0)},
    {"lineHeight", value<CSSTextDouble>(14)}, // TODO - should inherit from fontSize
    {"textAlign", value<CSSKeyword>("auto")},
    {"textDecorationLine", value<CSSKeyword>("none")},
    {"textShadowColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"textShadowOffset", record({{"width", value<CSSDouble>(0)}, {"height", value<CSSDouble>(0)}})},
    {"textShadowRadius", value<CSSDouble>(0)},
    {"textTransform", value<CSSKeyword>("none")},
    {"userSelect", value<CSSKeyword>("auto")},

    // Text (iOS)
    {"fontVariant", value<CSSDiscreteArray<CSSKeyword>>(std::vector<CSSKeyword>{})},
    {"textDecorationColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"textDecorationStyle", value<CSSKeyword>("solid")},
    {"writingDirection", value<CSSKeyword>("auto")},

    // Text (Android)
    {"textAlignVertical", value<CSSKeyword>("auto")},
    {"includeFontPadding", value<CSSBoolean>(false)},

    // Image
    {"resizeMode", value<CSSKeyword>("cover")},
    {"overlayColor", value<CSSColor, CSSPlatformColor>(BLACK)},
    {"tintColor", value<CSSColor, CSSPlatformColor>(BLACK)},
};

// =================
// SVG INTERPOLATORS
// =================

const InterpolatorFactoriesRecord SVG_COMMON_INTERPOLATORS = {
    // Color
    {"color", value<SVGBrush, CSSPlatformColor>(BLACK)},

    // Fill
    {"fill", value<SVGBrush, SVGPlatformBrush>(BLACK)},
    {"fillOpacity", value<CSSDouble>(1)},
    {"fillRule", value<CSSIndex>(0)},

    // Stroke
    {"stroke", value<SVGBrush, SVGPlatformBrush>(BLACK)},
    {"strokeWidth", value<CSSLength>(1, {RelativeTo::Parent, "width"})},
    {"strokeOpacity", value<CSSDouble>(1)},
    {"strokeDasharray", value<SVGStrokeDashArray, CSSKeyword>(SVGStrokeDashArray(), {RelativeTo::Parent, "width"})},
    {"strokeDashoffset", value<CSSLength>(0, {RelativeTo::Parent, "width"})},
    {"strokeLinecap", value<CSSIndex>(0)},
    {"strokeLinejoin", value<CSSIndex>(0)},
    {"strokeMiterlimit", value<CSSDouble>(4)},
    {"vectorEffect", value<CSSIndex>(0)},

    // Clip
    {"clipRule", value<CSSKeyword>("nonzero")},
    {"clipPath", value<CSSKeyword>("none")},

    // Transform
    {"translateX", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"translateY", value<CSSLength>(0, {RelativeTo::Self, "height"})},
    {"originX", value<CSSLength>(0, {RelativeTo::Self, "width"})},
    {"originY", value<CSSLength>(0, {RelativeTo::Self, "height"})},
    {"scaleX", value<CSSDouble>(1)},
    {"scaleY", value<CSSDouble>(1)},
    {"skewX", value<CSSAngle>(0)},
    {"skewY", value<CSSAngle>(0)},
    {"rotation", value<CSSAngle>(0)},

    // General
    {"opacity", value<CSSDouble>(1)},
};

// ================================
// SVG Component-Specific Interpolators
// ================================

const InterpolatorFactoriesRecord SVG_CIRCLE_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"cx", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"cy", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         {"r", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
     }});

const InterpolatorFactoriesRecord SVG_ELLIPSE_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"cx", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"cy", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         {"rx", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"ry", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
     }});

const InterpolatorFactoriesRecord SVG_IMAGE_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"x", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"y", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         {"width", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"height", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         // TODO: Check why this is not supported in RN-SVG and add support
         // {"align", value<CSSKeyword>("xMidYMid")},
         // {"meetOrSlice", value<CSSIndex>(0)},
     }});

const InterpolatorFactoriesRecord SVG_LINE_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"x1", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"y1", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         {"x2", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"y2", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
     }});

const InterpolatorFactoriesRecord SVG_LINEAR_GRADIENT_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"x1", value<CSSLength, CSSKeyword>("0%", {RelativeTo::Self, "width"})},
         {"x2", value<CSSLength, CSSKeyword>("100%", {RelativeTo::Self, "width"})},
         {"y1", value<CSSLength, CSSKeyword>("0%", {RelativeTo::Self, "height"})},
         {"y2", value<CSSLength, CSSKeyword>("0%", {RelativeTo::Self, "height"})},
         {"gradient", value<SVGStops>(SVGStops())},
         {"gradientUnits", value<CSSIndex>(0)},
         // TODO: Implement 'gradientTransform'
         // {"gradientTransform", value<CSSKeyword>("")},
     }});

const InterpolatorFactoriesRecord SVG_RECT_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"x", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"y", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         {"width", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         {"height", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "height"})},
         {"rx", value<CSSLength, CSSKeyword>(0, {RelativeTo::Self, "width"})},
         {"ry", value<CSSLength, CSSKeyword>(0, {RelativeTo::Self, "height"})},
     }});

const InterpolatorFactoriesRecord SVG_PATH_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"d", value<SVGPath>("")},
     }});

const InterpolatorFactoriesRecord SVG_PATTERN_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"x", value<CSSLength>(0, {RelativeTo::Parent, "width"})},
         {"y", value<CSSLength>(0, {RelativeTo::Parent, "height"})},
         {"width", value<CSSLength>(0, {RelativeTo::Parent, "width"})},
         {"height", value<CSSLength>(0, {RelativeTo::Parent, "height"})},
         {"patternUnits", value<CSSIndex>(0)},
         {"patternContentUnits", value<CSSIndex>(0)},
     }});

const InterpolatorFactoriesRecord SVG_RADIAL_GRADIENT_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"r", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "width"})},
         {"fx", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "width"})},
         {"fy", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "height"})},
         {"rx", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "width"})},
         {"ry", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "height"})},
         {"cx", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "width"})},
         {"cy", value<CSSLength, CSSKeyword>("50%", {RelativeTo::Self, "height"})},
         {"gradient", value<SVGStops>(SVGStops())},
         {"gradientUnits", value<CSSIndex>(0)},
         // TODO: Implement 'gradientTransform'
         // {"gradientTransform", value<CSSKeyword>("")},
     }});

const InterpolatorFactoriesRecord SVG_TEXT_INTERPOLATORS = mergeInterpolators(
    {SVG_COMMON_INTERPOLATORS,
     InterpolatorFactoriesRecord{
         {"x", value<CSSLengthArray>(CSSLengthArray(), {RelativeTo::Parent, "width"})},
         {"y", value<CSSLengthArray>(CSSLengthArray(), {RelativeTo::Parent, "height"})},
         {"dx", value<CSSLengthArray>(CSSLengthArray(), {RelativeTo::Parent, "width"})},
         {"dy", value<CSSLengthArray>(CSSLengthArray(), {RelativeTo::Parent, "height"})},
         {"rotate", value<CSSLengthArray>(CSSLengthArray(), {RelativeTo::Parent, "width"})},
         // TODO: Implement when supported by RNSVG
         //  {"textLength", value<CSSLength, CSSKeyword>(0, {RelativeTo::Parent, "width"})},
         //  {"lengthAdjust", value<CSSKeyword>("spacing")},
     }});

// ==================
// COMPONENT REGISTRY
// ==================

constexpr bool SVG_FEATURE_ENABLED = StaticFeatureFlags::getFlag("EXPERIMENTAL_CSS_ANIMATIONS_FOR_SVG_COMPONENTS");

ComponentInterpolatorsMap initializeRegistry() {
  ComponentInterpolatorsMap registry = {};

  if (SVG_FEATURE_ENABLED) {
    // SVG Components
    registry["RNSVGCircle"] = SVG_CIRCLE_INTERPOLATORS;
    registry["RNSVGEllipse"] = SVG_ELLIPSE_INTERPOLATORS;
    registry["RNSVGImage"] = SVG_IMAGE_INTERPOLATORS;
    registry["RNSVGLine"] = SVG_LINE_INTERPOLATORS;
    registry["RNSVGLinearGradient"] = SVG_LINEAR_GRADIENT_INTERPOLATORS;
    registry["RNSVGPath"] = SVG_PATH_INTERPOLATORS;
    registry["RNSVGPattern"] = SVG_PATTERN_INTERPOLATORS;
    registry["RNSVGRect"] = SVG_RECT_INTERPOLATORS;
    registry["RNSVGRadialGradient"] = SVG_RADIAL_GRADIENT_INTERPOLATORS;
    registry["RNSVGText"] = SVG_TEXT_INTERPOLATORS;
  }

  return registry;
}

ComponentInterpolatorsMap registry = initializeRegistry();

} // namespace

const InterpolatorFactoriesRecord &getComponentInterpolators(const std::string &nativeComponentName) {
  if (auto it = registry.find(nativeComponentName); it != registry.end()) {
    return it->second;
  }

  // Use SVG common interpolators as a fallback for unregistered SVG components
  if (SVG_FEATURE_ENABLED && nativeComponentName.starts_with("RNSVG")) {
    return SVG_COMMON_INTERPOLATORS;
  }

  // Use default style interpolators as a fallback for unknown components
  // (e.g. ExpoImage, which is not a RN component but should support RN Image styles)
  return STYLE_INTERPOLATORS;
}

} // namespace reanimated::css
