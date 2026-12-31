#import <reanimated/Tools/ReanimatedSystraceSection.h>
#import <reanimated/apple/NativeAnimations/REANativeAnimationPlatform.h>
#import <reanimated/apple/REASlowAnimations.h>
#import <reanimated/apple/REAUIView.h>

#import <React/RCTAssert.h>
#import <React/RCTComponentViewProtocol.h>
#import <React/RCTComponentViewRegistry.h>
#import <React/RCTConversions.h>
#import <React/RCTFabricSurface.h>
#import <React/RCTMountingManager.h>
#import <React/RCTUtils.h>
#import <react/renderer/components/view/ViewShadowNode.h>
#import <reanimated/Compat/ReactNativeDebug.h>
#import <reanimated/Compat/ReactNativeView.h>

#import <QuartzCore/QuartzCore.h>

#import <algorithm>
#import <cmath>
#import <cstdint>
#import <cstring>
#import <iterator>
#import <limits>
#import <ranges>
#import <string>
#import <unordered_map>
#import <utility>
#import <variant>
#import <vector>

@interface REANativeAnimationDelegate : NSObject <CAAnimationDelegate>
- (instancetype)initWithStopHandler:(void (^)(BOOL finished))stopHandler;
@end

@implementation REANativeAnimationDelegate {
  void (^_stopHandler)(BOOL);
}

- (instancetype)initWithStopHandler:(void (^)(BOOL finished))stopHandler
{
  if (self = [super init]) {
    _stopHandler = [stopHandler copy];
  }
  return self;
}

- (void)animationDidStop:(CAAnimation *)animation finished:(BOOL)finished
{
  _stopHandler(finished);
}

@end

namespace reanimated::native_animation {

namespace {

NSString *keyPathForTarget(const AnimationTarget target)
{
  switch (target) {
    case AnimationTarget::Opacity:
      return @"opacity";
    case AnimationTarget::Position:
      return @"position";
    case AnimationTarget::PositionX:
      return @"position.x";
    case AnimationTarget::PositionY:
      return @"position.y";
    case AnimationTarget::Size:
      return @"bounds.size";
    case AnimationTarget::Width:
      return @"bounds.size.width";
    case AnimationTarget::Height:
      return @"bounds.size.height";
    case AnimationTarget::BackgroundColor:
      return @"backgroundColor";
    case AnimationTarget::BorderColor:
      return @"borderColor";
    case AnimationTarget::BorderRadius:
      return @"cornerRadius";
    case AnimationTarget::ShadowColor:
      return @"shadowColor";
    case AnimationTarget::ShadowOpacity:
      return @"shadowOpacity";
    case AnimationTarget::ShadowRadius:
      return @"shadowRadius";
    case AnimationTarget::ShadowOffset:
      return @"shadowOffset";
    case AnimationTarget::Transform:
      return @"transform";
  }
}

/// A perspective has no value function. A track holds one value for it.
CAValueFunctionName valueFunctionNameForKind(const TransformOperationKind kind)
{
  switch (kind) {
    case TransformOperationKind::TranslateX:
      return kCAValueFunctionTranslateX;
    case TransformOperationKind::TranslateY:
      return kCAValueFunctionTranslateY;
    case TransformOperationKind::Scale:
      return kCAValueFunctionScale;
    case TransformOperationKind::ScaleX:
      return kCAValueFunctionScaleX;
    case TransformOperationKind::ScaleY:
      return kCAValueFunctionScaleY;
    case TransformOperationKind::RotateX:
      return kCAValueFunctionRotateX;
    case TransformOperationKind::RotateY:
      return kCAValueFunctionRotateY;
    case TransformOperationKind::RotateZ:
      return kCAValueFunctionRotateZ;
    case TransformOperationKind::Perspective:
      return nil;
  }
}

/// The components whose picture with a transform track is equal to the picture of the frame driver.
bool playsTransform(const char *componentName)
{
  static constexpr const char *components[] = {"View", "Paragraph", "Image"};
  return std::ranges::any_of(
      components, [componentName](const char *component) { return std::strcmp(componentName, component) == 0; });
}

NSString *const kAnimationKeyPrefix = @"reanimated.";

NSString *animationKeyForTrack(const TrackKey &track)
{
  return [NSString stringWithFormat:@"%@%u.%llu.%u",
                                    kAnimationKeyPrefix,
                                    static_cast<unsigned>(track.handle.owner),
                                    track.handle.generation,
                                    static_cast<unsigned>(track.target)];
}

CGColorSpaceRef sharedSRGBColorSpace()
{
  static CGColorSpaceRef space = nullptr;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{ space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB); });
  return space;
}

facebook::react::Transform matrixOf(const CATransform3D &transform)
{
  facebook::react::Transform matrix;
  const CGFloat cells[] = {
      transform.m11,
      transform.m12,
      transform.m13,
      transform.m14,
      transform.m21,
      transform.m22,
      transform.m23,
      transform.m24,
      transform.m31,
      transform.m32,
      transform.m33,
      transform.m34,
      transform.m41,
      transform.m42,
      transform.m43,
      transform.m44};
  std::copy(std::begin(cells), std::end(cells), matrix.matrix.begin());
  return matrix;
}

struct ObjectFromValueVisitor {
  id operator()(const double scalar) const
  {
    return @(scalar);
  }
  id operator()(const AnimationSize &size) const
  {
#if TARGET_OS_OSX
    return [NSValue valueWithSize:NSMakeSize(size.width, size.height)];
#else
    return [NSValue valueWithCGSize:CGSizeMake(size.width, size.height)];
#endif
  }
  id operator()(const AnimationColor &color) const
  {
    const CGFloat components[4] = {color.red, color.green, color.blue, color.alpha};
    return (__bridge_transfer id)CGColorCreate(sharedSRGBColorSpace(), components);
  }
};

id objectFromValue(const AnimationValue &value)
{
  return std::visit(ObjectFromValueVisitor{}, value);
}

id objectFromTransform(const AnimationTransform &transform)
{
  return [NSValue valueWithCATransform3D:RCTCATransform3DFromTransformMatrix(matrixOf(transform))];
}

struct EndObjectVisitor {
  id operator()(const ValueTimeline &timeline) const
  {
    return objectFromValue(timeline.segments.back().endValue);
  }
  id operator()(const TransformTimelines &body) const
  {
    return objectFromTransform(endpointsOf(body).end);
  }
};

/// The model value that holds the end of the track.
id endObjectOf(const AnimationTrack &track)
{
  return std::visit(EndObjectVisitor{}, track.body);
}

struct ModelMatchesVisitor {
  id model;

  static bool isClose(const double lhs, const double rhs)
  {
    return std::abs(lhs - rhs) <= ENDPOINT_TOLERANCE;
  }

  bool operator()(const double scalar) const
  {
    return isClose([model doubleValue], scalar);
  }
  bool operator()(const AnimationSize &size) const
  {
#if TARGET_OS_OSX
    const NSSize modelSize = [model sizeValue];
#else
    const CGSize modelSize = [model CGSizeValue];
#endif
    return isClose(modelSize.width, size.width) && isClose(modelSize.height, size.height);
  }
  bool operator()(const AnimationColor &color) const
  {
    return CGColorEqualToColor((__bridge CGColorRef)model, (__bridge CGColorRef)ObjectFromValueVisitor{}(color));
  }
};

struct ModelMatchesEndpointVisitor {
  id model;

  bool operator()(const ValueTimeline &timeline) const
  {
    return std::visit(ModelMatchesVisitor{model}, timeline.segments.back().endValue);
  }
  bool operator()(const TransformTimelines &body) const
  {
    return isSameMatrixExceptPerspective(matrixOf([model CATransform3DValue]), matrixOf(endpointsOf(body).end));
  }
};

bool modelMatchesEndpoint(CALayer *layer, const AnimationTrack &track)
{
  id model = [layer valueForKeyPath:keyPathForTarget(track.target)];
  return model != nil && std::visit(ModelMatchesEndpointVisitor{model}, track.body);
}

/// React Native multiplies the layer opacity by the opacity filter, so the model does not hold the prop.
bool hasOpacityFilter(const facebook::react::ViewProps &viewProps)
{
  return std::ranges::any_of(viewProps.filter, [](const facebook::react::FilterFunction &filter) {
    return filter.type == facebook::react::FilterType::Opacity &&
        std::get<facebook::react::Float>(filter.parameters) != 1;
  });
}

bool hasOpacityFilter(REAUIView<RCTComponentViewProtocol> *view)
{
  const auto viewProps = std::dynamic_pointer_cast<const facebook::react::ViewProps>([view props]);
  return viewProps != nullptr && hasOpacityFilter(*viewProps);
}

/// True when React Native draws the same corner radii at each size of a track: it resolves a percent with the
/// size, and it makes the two radii of a side fit that side.
bool hasConstantRadius(
    const facebook::react::ViewProps &viewProps,
    const facebook::react::LayoutMetrics &layoutMetrics,
    const double leastLength)
{
  using namespace facebook::react;
  const bool isRTL = layoutMetrics.layoutDirection == LayoutDirection::RightToLeft;
  const auto radii = viewProps.borderRadii.resolve(isRTL, ValueUnit{0.0f, UnitType::Point});
  const auto &[value, unit] = radii.topLeft;
  const auto &size = layoutMetrics.frame.size;
  const double largestFittingDiameter = std::min<double>({leastLength, size.width, size.height});
  return radii.isUniform() && (value == 0 || (unit == UnitType::Point && 2 * value <= largestFittingDiameter));
}

/// False when React Native draws a part of the view from the size at the mount: a private layer, a shadow
/// path, a corner radius, a transform origin, or a percent translation.
bool pictureFollowsBounds(
    const facebook::react::ViewProps &viewProps,
    const facebook::react::LayoutMetrics &layoutMetrics,
    const double leastLength)
{
  using namespace facebook::react;
  const auto borderMetrics = viewProps.resolveBorderMetrics(layoutMetrics);
  const bool hasNoBorder = borderMetrics.borderWidths.isUniform() && borderMetrics.borderWidths.left == 0 &&
      borderMetrics.borderColors.isUniform() && borderMetrics.borderStyles.isUniform() &&
      borderMetrics.borderStyles.left == BorderStyle::Solid;
  const bool hasOnlyOpacityFilters = std::ranges::all_of(
      viewProps.filter, [](const FilterFunction &filter) { return filter.type == FilterType::Opacity; });
  return hasNoBorder && hasConstantRadius(viewProps, layoutMetrics, leastLength) && viewProps.outlineWidth == 0 &&
      viewProps.boxShadow.empty() && hasOnlyOpacityFilters && viewProps.backgroundImage.empty() &&
      viewProps.shadowOpacity == 0 && !hasSizeDependentTransform(viewProps);
}

/// The mounted form: a private layer has no delegate.
bool pictureFollowsBounds(REAUIView *view)
{
  CALayer *layer = view.layer;
  if (layer.mask != nil) {
    return false;
  }
  for (CALayer *sublayer in layer.sublayers) {
    if (sublayer.delegate == nil) {
      return false;
    }
  }
  return true;
}

/// The least value in the progress range of each segment of a width or height track. A track from the value on
/// screen has no known least value.
double leastLengthOf(const AnimationTrack &track)
{
  const auto &timeline = std::get<ValueTimeline>(track.body);
  const auto *start = std::get_if<AnimationValue>(&timeline.start);
  if (start == nullptr) {
    return -std::numeric_limits<double>::infinity();
  }
  double from = std::get<double>(*start);
  double least = from;
  for (const auto &segment : timeline.segments) {
    const double to = std::get<double>(segment.endValue);
    const auto [leastProgress, largestProgress] = narrowProgressRangeOf(segment.timingFromPrevious);
    least = std::min({least, from + leastProgress * (to - from), from + largestProgress * (to - from)});
    from = to;
  }
  return least;
}

bool playsTiming(const AnimationTiming &timing)
{
  return std::ranges::find(kCoreAnimationTimingKinds, kindOf(timing)) != kCoreAnimationTimingKinds.end();
}

template <typename Value>
bool hasSpring(const std::vector<TimelineSegment<Value>> &segments)
{
  return std::ranges::any_of(segments, [](const TimelineSegment<Value> &segment) {
    return std::holds_alternative<SpringTiming>(segment.timingFromPrevious);
  });
}

/// A spring plays as one animation for its whole timeline. When it holds its end, Core Animation shows the
/// spring value just before the end and not the end value.
template <typename Value>
std::optional<UnsupportedTargetCause> timingsCause(
    const std::vector<TimelineSegment<Value>> &segments,
    const EndpointPolicy endpointPolicy)
{
  const bool playsEachTiming = std::ranges::all_of(
      segments, [](const TimelineSegment<Value> &segment) { return playsTiming(segment.timingFromPrevious); });
  if (!playsEachTiming) {
    return UnsupportedTargetCause::TimingKind;
  }
  if (hasSpring(segments) && (segments.size() != 1 || endpointPolicy == EndpointPolicy::HoldWithoutCommit)) {
    return UnsupportedTargetCause::SpringForm;
  }
  return std::nullopt;
}

struct TimingsCauseVisitor {
  EndpointPolicy endpointPolicy;

  std::optional<UnsupportedTargetCause> operator()(const ValueTimeline &timeline) const
  {
    return timingsCause(timeline.segments, endpointPolicy);
  }
  std::optional<UnsupportedTargetCause> operator()(const TransformTimelines &body) const
  {
    for (const auto &operation : body.operations) {
      if (const auto cause = timingsCause(operation.segments, endpointPolicy)) {
        return cause;
      }
    }
    return std::nullopt;
  }
};

std::optional<UnsupportedTargetCause> timingsCause(const AnimationTrack &track)
{
  return std::visit(TimingsCauseVisitor{track.endpointPolicy}, track.body);
}

struct TimingFunctionVisitor {
  CAMediaTimingFunction *operator()(const LinearTiming &) const
  {
    return [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionLinear];
  }
  CAMediaTimingFunction *operator()(const CubicBezierTiming &bezier) const
  {
    return [CAMediaTimingFunction functionWithControlPoints:(float)bezier.x1:(float)bezier.y1:(float)bezier.x2:(float)
                                                                                                                   bezier.y2];
  }
  template <typename UnplayedTiming>
  CAMediaTimingFunction *operator()(const UnplayedTiming &) const
  {
    react_native_assert(false && "resolve refuses a timing that Core Animation does not play");
    return nil;
  }
};

id currentVisualValue(CALayer *layer, NSString *keyPath)
{
  return [[layer presentationLayer] valueForKeyPath:keyPath] ?: [layer valueForKeyPath:keyPath];
}

/// The value that React Native gives `allowsEdgeAntialiasing` with the transform of a view: the `transform`
/// block of `updateProps:oldProps:` in `RCTViewComponentView.mm`.
bool hasEdgeAntialiasingInReactNative(const CATransform3D &transform)
{
  return transform.m12 != 0 || transform.m21 != 0 || transform.m34 != 0;
}

/// A part of the time of a track, in offsets. The delay of the track is the part before 0.
struct TimeSpan {
  double start;
  double end;
};

/// The offset at which the delay of the track starts.
double delayStartOf(const AnimationTrack &track)
{
  return track.delayMs > 0 ? -1 : 0;
}

/// The spans of the time of the track in which a rotation about the axis has a value other than 0. In the delay
/// of the track each operation has its start value.
std::vector<TimeSpan> spansOfRotationAbout(const AnimationTrack &track, const TransformOperationKind axis)
{
  std::vector<TimeSpan> spans;
  for (const OperationTimeline &operation : std::get<TransformTimelines>(track.body).operations) {
    if (operation.kind != axis) {
      continue;
    }
    double startOffset = delayStartOf(track);
    double startValue = operation.start;
    const auto addSpanTo = [&](const double endOffset, const double endValue) {
      if (startOffset < endOffset && (startValue != 0 || endValue != 0)) {
        spans.push_back({.start = startOffset, .end = endOffset});
      }
      startOffset = endOffset;
      startValue = endValue;
    };
    addSpanTo(0, operation.start);
    for (const auto &segment : operation.segments) {
      addSpanTo(segment.endOffset, segment.endValue);
    }
  }
  return spans;
}

std::vector<TimeSpan> timeInCommon(const std::vector<TimeSpan> &spans, const std::vector<TimeSpan> &otherSpans)
{
  std::vector<TimeSpan> common;
  for (const TimeSpan &span : spans) {
    for (const TimeSpan &other : otherSpans) {
      const TimeSpan overlap{.start = std::max(span.start, other.start), .end = std::min(span.end, other.end)};
      if (overlap.start < overlap.end) {
        common.push_back(overlap);
      }
    }
  }
  return common;
}

/// The spans of the time of the track in which the transform has a rotation about the Z axis, a perspective,
/// or rotations about the X and the Y axes at one time, in the order of their starts. The frame driver writes
/// such a transform to the model, and React Native gives it edge antialiasing.
std::vector<TimeSpan> spansWithEdgeAntialiasingInFrameDriver(const AnimationTrack &track)
{
  const auto *body = std::get_if<TransformTimelines>(&track.body);
  if (body == nullptr) {
    return {};
  }
  const bool hasPerspective = std::ranges::any_of(body->operations, [](const OperationTimeline &operation) {
    return operation.kind == TransformOperationKind::Perspective;
  });
  if (hasPerspective) {
    return {{.start = delayStartOf(track), .end = 1}};
  }
  auto spans = spansOfRotationAbout(track, TransformOperationKind::RotateZ);
  std::ranges::copy(
      timeInCommon(
          spansOfRotationAbout(track, TransformOperationKind::RotateX),
          spansOfRotationAbout(track, TransformOperationKind::RotateY)),
      std::back_inserter(spans));
  std::ranges::sort(spans, {}, &TimeSpan::start);
  return spans;
}

/// True when the spans, in the order of their starts, have each time of `span` between them.
bool isInside(const TimeSpan &span, const std::vector<TimeSpan> &spans)
{
  double coveredTo = span.start;
  for (const TimeSpan &each : spans) {
    if (each.start > coveredTo) {
      break;
    }
    coveredTo = std::max(coveredTo, each.end);
  }
  return coveredTo >= span.end;
}

/// A layer has one value of edge antialiasing for the time of a track and its delay, and the frame driver has
/// one for each frame. False when the frame driver has edge antialiasing in only a part of that time: the
/// edges of the view differ in the other part.
bool hasEdgesOfFrameDriver(const AnimationTrack &track)
{
  const auto spans = spansWithEdgeAntialiasingInFrameDriver(track);
  return spans.empty() || isInside({.start = delayStartOf(track), .end = 1}, spans);
}

/// The edge antialiasing that a `Transform` track gives its layer, as the frame driver has it.
struct TrackEdgeAntialiasing {
  /// For the time of the track and its delay.
  bool duringTrack{false};
  /// While the track holds its end value after that time.
  bool atHeldEnd{false};
};

TrackEdgeAntialiasing edgeAntialiasingOf(const AnimationTrack &track)
{
  if (track.target != AnimationTarget::Transform) {
    return {};
  }
  return {
      .duringTrack = !spansWithEdgeAntialiasingInFrameDriver(track).empty(),
      .atHeldEnd = hasEdgeAntialiasingInReactNative([endObjectOf(track) CATransform3DValue])};
}

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
std::vector<double> componentsOfValue(id value)
{
  if ([value isKindOfClass:[NSNumber class]]) {
    return {[value doubleValue]};
  }
  if ([value isKindOfClass:[NSArray class]]) {
    std::vector<double> components;
    for (NSNumber *number in value) {
      components.push_back(number.doubleValue);
    }
    return components;
  }
  if (![value isKindOfClass:[NSValue class]]) {
    return {};
  }
  const char *type = [value objCType];
  if (strcmp(type, @encode(CATransform3D)) == 0) {
    const auto matrix = matrixOf([value CATransform3DValue]).matrix;
    return {matrix.begin(), matrix.end()};
  }
  if (strcmp(type, @encode(CGPoint)) == 0) {
#if TARGET_OS_OSX
    const NSPoint point = [value pointValue];
#else
    const CGPoint point = [value CGPointValue];
#endif
    return {point.x, point.y};
  }
  if (strcmp(type, @encode(CGSize)) == 0) {
#if TARGET_OS_OSX
    const NSSize size = [value sizeValue];
#else
    const CGSize size = [value CGSizeValue];
#endif
    return {size.width, size.height};
  }
  return {};
}

/// A spring member has the key times of one segment.
PlaybackMember playbackMemberOf(CAPropertyAnimation *animation)
{
  NSString *function = animation.valueFunction.name;
  NSString *property =
      function == nil ? animation.keyPath : [NSString stringWithFormat:@"%@.%@", animation.keyPath, function];
  PlaybackMember member{.property = property.UTF8String};
  if ([animation isKindOfClass:[CABasicAnimation class]]) {
    CABasicAnimation *basic = (CABasicAnimation *)animation;
    member.values = {componentsOfValue(basic.fromValue), componentsOfValue(basic.toValue)};
    member.keyTimes = {0, 1};
    return member;
  }
  CAKeyframeAnimation *keyframes = (CAKeyframeAnimation *)animation;
  for (id value in keyframes.values) {
    member.values.push_back(componentsOfValue(value));
  }
  for (NSNumber *keyTime in keyframes.keyTimes) {
    member.keyTimes.push_back(keyTime.doubleValue);
  }
  return member;
}

std::vector<PlaybackMember> playbackMembers(CALayer *layer, const AnimationTarget target)
{
  NSString *targetSuffix = [NSString stringWithFormat:@".%u", static_cast<unsigned>(target)];
  std::vector<PlaybackMember> members;
  for (NSString *key in layer.animationKeys) {
    if (![key hasPrefix:kAnimationKeyPrefix] || ![key hasSuffix:targetSuffix]) {
      continue;
    }
    CAAnimation *playback = [layer animationForKey:key];
    NSArray<CAAnimation *> *animations =
        [playback isKindOfClass:[CAAnimationGroup class]] ? ((CAAnimationGroup *)playback).animations : @[ playback ];
    for (CAPropertyAnimation *animation in animations) {
      members.push_back(playbackMemberOf(animation));
    }
  }
  return members;
}

std::size_t reanimatedAnimationKeyCount(CALayer *layer)
{
  std::size_t count = 0;
  for (NSString *key in layer.animationKeys) {
    if ([key hasPrefix:kAnimationKeyPrefix]) {
      ++count;
    }
  }
  return count;
}
#endif // !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)

/// One value, at one key time, for the start of the timeline and for the end of each segment.
struct KeyframeCurve {
  NSArray *values;
  NSArray<NSNumber *> *keyTimes;
  NSArray<CAMediaTimingFunction *> *timingFunctions;
};

/// A timeline of one spring segment.
struct SpringCurve {
  id fromValue;
  id toValue;
  SpringTiming timing;
};

using MemberCurve = std::variant<KeyframeCurve, SpringCurve>;

/// One physical animation of a track.
struct TrackMember {
  NSString *keyPath;
  MemberCurve curve;
  bool isAdditive{false};
  CAValueFunction *valueFunction{nil};
};

/// Null when the timeline is not one spring segment.
template <typename Value>
const SpringTiming *springOfTimeline(const std::vector<TimelineSegment<Value>> &segments)
{
  return segments.size() == 1 ? std::get_if<SpringTiming>(&segments.front().timingFromPrevious) : nullptr;
}

/// The curve of a timeline that starts at `startValue`. `objectOf` gives the object of an end value.
template <typename Value, typename ObjectOf>
MemberCurve curveOf(const std::vector<TimelineSegment<Value>> &segments, id startValue, const ObjectOf &objectOf)
{
  if (const auto *spring = springOfTimeline(segments)) {
    return SpringCurve{.fromValue = startValue, .toValue = objectOf(segments.front().endValue), .timing = *spring};
  }
  NSMutableArray *values = [NSMutableArray arrayWithObject:startValue];
  NSMutableArray<NSNumber *> *keyTimes = [NSMutableArray arrayWithObject:@0];
  NSMutableArray<CAMediaTimingFunction *> *timingFunctions = [NSMutableArray array];
  for (const auto &segment : segments) {
    [values addObject:objectOf(segment.endValue)];
    [keyTimes addObject:@(segment.endOffset)];
    [timingFunctions addObject:std::visit(TimingFunctionVisitor{}, segment.timingFromPrevious)];
  }
  return KeyframeCurve{.values = values, .keyTimes = keyTimes, .timingFunctions = timingFunctions};
}

/// A spring timing is in the time of its segment, which lasts `duration` seconds. Core Animation takes the spring
/// in seconds.
struct PropertyAnimationVisitor {
  NSString *keyPath;
  CFTimeInterval duration;

  CAPropertyAnimation *operator()(const KeyframeCurve &curve) const
  {
    CAKeyframeAnimation *animation = [CAKeyframeAnimation animationWithKeyPath:keyPath];
    animation.values = curve.values;
    animation.keyTimes = curve.keyTimes;
    animation.timingFunctions = curve.timingFunctions;
    return animation;
  }
  CAPropertyAnimation *operator()(const SpringCurve &curve) const
  {
    const auto &[decay, frequency, initialVelocity] = curve.timing;
    CASpringAnimation *animation = [CASpringAnimation animationWithKeyPath:keyPath];
    animation.fromValue = curve.fromValue;
    animation.toValue = curve.toValue;
    animation.mass = 1;
    animation.stiffness = (decay * decay + frequency * frequency) / (duration * duration);
    animation.damping = 2 * decay / duration;
    animation.initialVelocity = initialVelocity / duration;
    return animation;
  }
};

CAPropertyAnimation *makePropertyAnimation(const TrackMember &member, const CFTimeInterval duration)
{
  CAPropertyAnimation *animation = std::visit(PropertyAnimationVisitor{member.keyPath, duration}, member.curve);
  animation.duration = duration;
  animation.additive = member.isAdditive;
  animation.valueFunction = member.valueFunction;
  return animation;
}

/// The curve with each value `value` changed to `(value - model) * scale`.
struct OffsetCurveVisitor {
  double model;
  double scale;

  NSNumber *offsetOf(NSNumber *value) const
  {
    return @((value.doubleValue - model) * scale);
  }
  MemberCurve operator()(const KeyframeCurve &curve) const
  {
    NSMutableArray<NSNumber *> *offsets = [NSMutableArray arrayWithCapacity:curve.values.count];
    for (NSNumber *value in curve.values) {
      [offsets addObject:offsetOf(value)];
    }
    return KeyframeCurve{.values = offsets, .keyTimes = curve.keyTimes, .timingFunctions = curve.timingFunctions};
  }
  MemberCurve operator()(const SpringCurve &curve) const
  {
    return SpringCurve{
        .fromValue = offsetOf(curve.fromValue), .toValue = offsetOf(curve.toValue), .timing = curve.timing};
  }
};

TrackMember makeOffsetMember(const TrackMember &member, NSString *keyPath, const double model, const double scale)
{
  return {.keyPath = keyPath, .curve = std::visit(OffsetCurveVisitor{model, scale}, member.curve), .isAdditive = true};
}

/// A curve that holds `value` for the time of its track.
KeyframeCurve heldCurveOf(id value)
{
  NSArray *values = @[ value, value ];
  NSArray<NSNumber *> *keyTimes = @[ @0, @1 ];
  NSArray<CAMediaTimingFunction *> *timingFunctions = @[ TimingFunctionVisitor{}(LinearTiming{}) ];
  return {.values = values, .keyTimes = keyTimes, .timingFunctions = timingFunctions};
}

/// A member that holds `transform` for the time of its track.
TrackMember makeHeldTransformMember(const AnimationTransform &transform, const bool isAdditive)
{
  return {
      .keyPath = keyPathForTarget(AnimationTarget::Transform),
      .curve = heldCurveOf(objectFromTransform(transform)),
      .isAdditive = isAdditive};
}

TrackMember makeOperationMember(const OperationTimeline &operation, const bool holdsStartValue)
{
  const bool changesValue = std::ranges::any_of(
      operation.segments, [&operation](const auto &segment) { return segment.endValue != operation.start; });
  if (holdsStartValue || !changesValue) {
    return makeHeldTransformMember(AnimationTransform{{{operation.kind, operation.start}}}, true);
  }
  const bool hasThreeFactors = operation.kind == TransformOperationKind::Scale;
  const auto objectOf = [hasThreeFactors](const double value) -> id {
    return hasThreeFactors ? @[ @(value), @(value), @(value) ] : @(value);
  };
  return {
      .keyPath = keyPathForTarget(AnimationTarget::Transform),
      .curve = curveOf(operation.segments, objectOf(operation.start), objectOf),
      .isAdditive = true,
      .valueFunction = [CAValueFunction functionWithName:valueFunctionNameForKind(operation.kind)]};
}

/// The first member hides the model and each animation before it. The screen applies the members after it to
/// a point in their order, and a style transform applies its last operation first. `presentationLayer.transform`
/// applies them in the opposite order, so only pixels prove the order.
std::vector<TrackMember> makeTransformMembers(const TransformTimelines &body, const bool holdsStartValue)
{
  std::vector<TrackMember> members{makeHeldTransformMember(AnimationTransform{}, false)};
  for (const auto &operation : std::views::reverse(body.operations)) {
    members.push_back(makeOperationMember(operation, holdsStartValue));
  }
  return members;
}

std::optional<double> stillValueOf(const AnimationTrack &track)
{
  const auto *timeline = std::get_if<ValueTimeline>(&track.body);
  const bool isScalarGeometry = track.target == AnimationTarget::PositionX ||
      track.target == AnimationTarget::PositionY || isSizeTarget(track.target);
  if (timeline == nullptr || !isScalarGeometry || track.durationMs <= 0 ||
      track.endpointPolicy != EndpointPolicy::MountedModelMustMatchEndpoint || timeline->segments.size() != 1) {
    return std::nullopt;
  }
  const auto *start = std::get_if<AnimationValue>(&timeline->start);
  const auto *startValue = start == nullptr ? nullptr : std::get_if<double>(start);
  const auto &segment = timeline->segments.front();
  const auto *endValue = std::get_if<double>(&segment.endValue);
  if (startValue == nullptr || endValue == nullptr || *endValue != *startValue ||
      !std::holds_alternative<LinearTiming>(segment.timingFromPrevious)) {
    return std::nullopt;
  }
  return *startValue;
}

class CoreAnimationPlatform;

class CoreAnimationMountedAnimation final : public MountedAnimation {
 public:
  CoreAnimationMountedAnimation(CoreAnimationPlatform &platform, CALayer *layer, const AnimationRequest &request)
      : platform_(platform), layer_(layer), request_(request)
  {
  }

  std::optional<AnimationResultReason> prepare(const std::vector<AnimationTarget> &interruptedTargets) override;
  void start(const std::vector<TrackKey> &replacedTracks) override;

 private:
  struct StartValueVisitor {
    CALayer *layer;
    NSString *keyPath;
    bool isInterrupting;

    id operator()(const AnimationValue &value) const
    {
      return objectFromValue(value);
    }
    id operator()(const VisualValueIfInterrupting &start) const
    {
      return isInterrupting ? currentVisualValue(layer, keyPath) : objectFromValue(start.otherwise);
    }
    id operator()(const ValueTimeline &timeline) const
    {
      return std::visit(*this, timeline.start);
    }
    id operator()(const TransformTimelines &body) const
    {
      return objectFromTransform(endpointsOf(body).start);
    }
  };

  CAAnimation *makeAnimation(const AnimationTrack &track, id startValue) const;
  CABasicAnimation *makeStillAnimation(const AnimationTrack &track) const;
  std::vector<TrackMember> makeMembers(const AnimationTrack &track, id startValue) const;
  std::vector<TrackMember> makeValueMembers(AnimationTarget target, const TrackMember &member) const;

  CoreAnimationPlatform &platform_;
  __strong CALayer *layer_;
  const AnimationRequest &request_;
  std::vector<__strong id> startValues_;
};

class CoreAnimationPlatform final : public NativeAnimationPlatform,
                                    public std::enable_shared_from_this<CoreAnimationPlatform> {
 public:
  explicit CoreAnimationPlatform(RCTSurfacePresenter *surfacePresenter) : surfacePresenter_(surfacePresenter) {}

  void setTrackEndListener(TrackEndListener listener) override
  {
    trackEndListener_ = std::move(listener);
  }

  std::optional<UnsupportedTargetCause> unsupportedTargetCause(
      const AnimationTrack &track,
      const facebook::react::ShadowView &view) override
  {
    using namespace facebook::react;
    using enum UnsupportedTargetCause;
    if (const auto cause = timingsCause(track)) {
      return cause;
    }
    const bool isLength = track.target == AnimationTarget::Width || track.target == AnimationTarget::Height;
    const double leastLength = isLength ? leastLengthOf(track) : 0;
    // Core Animation shows no layer while its size is below 0, and the frame driver shows the view.
    if (leastLength < 0) {
      return SizeBelowZero;
    }
    const bool changesSize = isSizeTarget(track.target) && changesValue(track);
    if (!view.traits.check(ShadowNodeTraits::Trait::ViewKind)) {
      return changesSize ? std::optional(NotViewKind) : std::nullopt;
    }
    const auto &viewProps = static_cast<const ViewProps &>(*view.props);
    if (track.target == AnimationTarget::Opacity) {
      return hasOpacityFilter(viewProps) ? std::optional(OpacityFilter) : std::nullopt;
    }
    if (!changesValue(track)) {
      return std::nullopt;
    }
    if (changesSize) {
      if (std::strcmp(view.componentName, ViewComponentName) != 0) {
        return SizeChangeOnComponent;
      }
      return pictureFollowsBounds(viewProps, view.layoutMetrics, leastLength) ? std::nullopt
                                                                              : std::optional(SizeDependentPicture);
    }
    if (track.target != AnimationTarget::Transform) {
      return std::nullopt;
    }
    if (!playsTransform(view.componentName)) {
      return TransformOnComponent;
    }
    if (hasSizeDependentTransform(viewProps)) {
      return SizeDependentTransform;
    }
    return hasEdgesOfFrameDriver(track) ? std::nullopt : std::optional(EdgeAntialiasing);
  }

  bool movesOnlyPlanarTransforms() const override
  {
    return false;
  }

  bool endsAtMountedTransform(const facebook::react::Transform &end, const facebook::react::Transform &mounted)
      const override
  {
    return isSameMatrixExceptPerspective(end, mounted);
  }

  double replacementLeadRefreshMs() const override
  {
#if TARGET_OS_IOS || TARGET_OS_TV
    return 1000.0 / UIScreen.mainScreen.maximumFramesPerSecond;
#else
    return 0;
#endif
  }

  bool playsSizeChange(const facebook::react::ShadowView & /*before*/, const facebook::react::ShadowView & /*after*/)
      override
  {
    return true;
  }

  bool isSurfaceRunning(const SurfaceId surfaceId) override
  {
    RCTAssertMainQueue();
    RCTFabricSurface *surface = [surfacePresenter_ surfaceForRootTag:surfaceId];
    return surface != nil && RCTSurfaceStageIsRunning(surface.stage);
  }

  bool isInWindow(const SurfaceId /*surfaceId*/, const Tag tag) override
  {
    RCTAssertMainQueue();
    return mountedView(tag).window != nil;
  }

  /// The pull, the mount, and the mount report of a transaction are one call of the mounting manager.
  std::optional<PullMount> mountOfPull(const SurfaceId /*surfaceId*/) override
  {
    RCTAssertMainQueue();
    return PullMount{++pullCount_, MountArrival::PlatformReports};
  }

  MountedAnimationResolution resolve(const AnimationRequest &request) override
  {
    ReanimatedSystraceSection section("CoreAnimationPlatform::resolve");
    RCTAssertMainQueue();
    REAUIView<RCTComponentViewProtocol> *view = mountedView(request.handle.tag);
    CALayer *layer = view.layer;
    if (layer == nil) {
      return AnimationResultReason::TargetUnavailable;
    }
    for (const auto &track : request.tracks) {
      if (timingsCause(track)) {
        return AnimationResultReason::UnsupportedRealization;
      }
      if (isSizeTarget(track.target) && changesValue(track) && !pictureFollowsBounds(view)) {
        return AnimationResultReason::UnsupportedRealization;
      }
      if (track.endpointPolicy != EndpointPolicy::MountedModelMustMatchEndpoint) {
        continue;
      }
      if (track.target == AnimationTarget::Opacity && hasOpacityFilter(view)) {
        return AnimationResultReason::UnsupportedRealization;
      }
      if (!modelMatchesEndpoint(layer, track)) {
        return AnimationResultReason::EndpointMismatch;
      }
    }
    return std::make_unique<CoreAnimationMountedAnimation>(*this, layer, request);
  }

  /// React Native can give the layer of a removed view to a new view in the same mount, before the owner of the
  /// tracks stops them.
  void viewsDidMount() override
  {
    RCTAssertMainQueue();
    Tracks tracksOnLostLayers;
    for (const auto &[track, layer] : tracks_) {
      if (mountedLayer(track.handle.tag) != layer) {
        tracksOnLostLayers.emplace(track, layer);
      }
    }
    for (const auto &[track, layer] : tracksOnLostLayers) {
      [layer removeAnimationForKey:animationKeyForTrack(track)];
    }
  }

  /// The layer keeps the model value during a track.
  void modelDidChange(const TrackKey & /*track*/, const double /*value*/) override {}

  void stop(const TrackKey &track, const TrackStopMode mode) override
  {
    ReanimatedSystraceSection section("CoreAnimationPlatform::stop");
    RCTAssertMainQueue();
    const auto trackIt = tracks_.find(track);
    if (trackIt == tracks_.end()) {
      return;
    }
    CALayer *layer = trackIt->second;
    NSString *keyPath = keyPathForTarget(track.target);
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    // A layer that left its view tag can already serve another component, so its model stays as it is.
    if (mode == TrackStopMode::KeepVisibleValue && mountedLayer(track.handle.tag) == layer) {
      [layer setValue:currentVisualValue(layer, keyPath) forKeyPath:keyPath];
    }
    release(trackIt);
    [layer removeAnimationForKey:animationKeyForTrack(track)];
    [CATransaction commit];
  }

  void postToUIThread(std::function<void()> operation) override
  {
    dispatch_async(dispatch_get_main_queue(), ^{ operation(); });
  }

#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  std::optional<TargetSample> sample(const Tag tag, const AnimationTarget target) override
  {
    RCTAssertMainQueue();
    CALayer *layer = mountedLayer(tag);
    if (layer == nil) {
      return std::nullopt;
    }
    NSString *keyPath = keyPathForTarget(target);
    return TargetSample{
        componentsOfValue([layer valueForKeyPath:keyPath]),
        componentsOfValue(currentVisualValue(layer, keyPath)),
        playbacksOn(layer),
        playbackMembers(layer, target),
        layer.allowsEdgeAntialiasing == YES};
  }

  ContainerSizes containerSizes() override
  {
    RCTAssertMainQueue();
    std::size_t animationKeys = 0;
    for (CALayer *layer in observedLayers_) {
      animationKeys += reanimatedAnimationKeyCount(layer);
    }
    return {{"tracks", tracks_.size()}, { "animationKeys", animationKeys }};
  }

  std::vector<TrackKey> playbacksOn(CALayer *layer) const
  {
    std::vector<TrackKey> playbacks;
    for (const auto &[track, trackLayer] : tracks_) {
      if (trackLayer == layer && [layer animationForKey:animationKeyForTrack(track)] != nil) {
        playbacks.push_back(track);
      }
    }
    return playbacks;
  }
#endif

  void replace(const TrackKey &track)
  {
    const auto trackIt = tracks_.find(track);
    if (trackIt == tracks_.end()) {
      return;
    }
    CALayer *layer = release(trackIt);
    [layer removeAnimationForKey:animationKeyForTrack(track)];
  }

  // A block captures a C++ reference as a reference, so the key comes by value.
  void play(
      const TrackKey track,
      CALayer *layer,
      CAAnimation *animation,
      const bool holdsEndValue,
      const TrackEdgeAntialiasing edgeAntialiasing)
  {
    const auto weakThis = weak_from_this();
    animation.delegate = [[REANativeAnimationDelegate alloc] initWithStopHandler:^(BOOL finished) {
      if (const auto strongThis = weakThis.lock()) {
        strongThis->onAnimationStopped(track, finished, holdsEndValue, edgeAntialiasing.atHeldEnd);
      }
    }];
    tracks_.emplace(track, layer);
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
    [observedLayers_ addObject:layer];
#endif
    if (track.target == AnimationTarget::Transform) {
      layer.allowsEdgeAntialiasing = edgeAntialiasing.duringTrack;
    }
    [layer addAnimation:animation forKey:animationKeyForTrack(track)];
  }

 private:
  using Tracks = std::unordered_map<TrackKey, __strong CALayer *, TrackKeyHash>;

  /// Takes a track from its layer. The edge antialiasing of the transform that a `Transform` track shows can
  /// differ from that of the model transform of its layer, so `play` gives the layer the edge antialiasing of
  /// the frame driver for the time of such a track. After that time, the layer has the value of React Native
  /// for its model transform.
  CALayer *release(const Tracks::iterator trackIt)
  {
    const TrackKey track = trackIt->first;
    CALayer *layer = trackIt->second;
    tracks_.erase(trackIt);
    if (track.target == AnimationTarget::Transform && !playsTransformOfNewView(layer, track.handle.tag)) {
      layer.allowsEdgeAntialiasing = hasEdgeAntialiasingInReactNative(layer.transform);
    }
    return layer;
  }

  /// True when the layer left the view of `formerTag` and has a `Transform` track of another view.
  bool playsTransformOfNewView(CALayer *layer, const Tag formerTag) const
  {
    if (mountedLayer(formerTag) == layer) {
      return false;
    }
    return std::ranges::any_of(tracks_, [layer](const auto &entry) {
      return entry.first.target == AnimationTarget::Transform && entry.second == layer;
    });
  }

  REAUIView<RCTComponentViewProtocol> *mountedView(const Tag tag) const
  {
    return [surfacePresenter_.mountingManager.componentViewRegistry findComponentViewWithTag:tag];
  }

  CALayer *mountedLayer(const Tag tag) const
  {
    return mountedView(tag).layer;
  }

  void onAnimationStopped(
      const TrackKey &track,
      const bool finished,
      const bool holdsEndValue,
      const bool hasEdgeAntialiasingAtHeldEnd)
  {
    ReanimatedSystraceSection section("CoreAnimationPlatform::onAnimationStopped");
    RCTAssertMainQueue();
    const auto trackIt = tracks_.find(track);
    if (trackIt == tracks_.end()) {
      return;
    }
    NSString *animationKey = animationKeyForTrack(track);
    // Core Animation can stop an animation that holds its end value but keep it on the layer, for example in the
    // background. The frame driver can continue only a layout hold, so a CSS hold stays.
    const bool keepsHeldAnimation = holdsEndValue && [trackIt->second animationForKey:animationKey] != nil;
    if (!finished && keepsHeldAnimation && track.handle.owner == AnimationOwner::CSSTransition) {
      return;
    }
    if (finished && holdsEndValue) {
      if (track.target == AnimationTarget::Transform) {
        // The layer shows the end value of the track until the release of the track.
        trackIt->second.allowsEdgeAntialiasing = hasEdgeAntialiasingAtHeldEnd;
      }
    } else {
      CALayer *layer = release(trackIt);
      if (holdsEndValue) {
        [layer removeAnimationForKey:animationKey];
      }
    }
    trackEndListener_(track, finished, std::nullopt);
  }

  __weak RCTSurfacePresenter *surfacePresenter_;
  TrackEndListener trackEndListener_;
  Tracks tracks_;
#if !defined(NDEBUG) || defined(REANIMATED_RUNTIME_TEST_HOOKS)
  NSHashTable<CALayer *> *observedLayers_ = [NSHashTable weakObjectsHashTable];
#endif
  std::uint64_t pullCount_{0};
};

std::optional<AnimationResultReason> CoreAnimationMountedAnimation::prepare(
    const std::vector<AnimationTarget> &interruptedTargets)
{
  ReanimatedSystraceSection section("CoreAnimationMountedAnimation::prepare");
  startValues_.reserve(request_.tracks.size());
  for (const auto &track : request_.tracks) {
    const bool isInterrupting =
        std::find(interruptedTargets.begin(), interruptedTargets.end(), track.target) != interruptedTargets.end();
    id startValue = std::visit(StartValueVisitor{layer_, keyPathForTarget(track.target), isInterrupting}, track.body);
    if (startValue == nil) {
      return AnimationResultReason::CurrentValueUnavailable;
    }
    startValues_.push_back(startValue);
  }
  return std::nullopt;
}

void CoreAnimationMountedAnimation::start(const std::vector<TrackKey> &replacedTracks)
{
  ReanimatedSystraceSection section("CoreAnimationMountedAnimation::start");
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  for (const auto &replacedTrack : replacedTracks) {
    platform_.replace(replacedTrack);
  }
  for (size_t index = 0; index < request_.tracks.size(); ++index) {
    const auto &track = request_.tracks[index];
    if (playbackOf(track) == TrackPlayback::Immediate) {
      continue;
    }
    if (track.endpointPolicy == EndpointPolicy::ExecutorCommitsEndpoint) {
      [layer_ setValue:endObjectOf(track) forKeyPath:keyPathForTarget(track.target)];
    }
    platform_.play(
        {request_.handle, track.target},
        layer_,
        makeAnimation(track, startValues_[index]),
        track.endpointPolicy == EndpointPolicy::HoldWithoutCommit,
        edgeAntialiasingOf(track));
  }
  [CATransaction commit];
}

CAAnimation *CoreAnimationMountedAnimation::makeAnimation(const AnimationTrack &track, id startValue) const
{
  const bool holdsEndValue = track.endpointPolicy == EndpointPolicy::HoldWithoutCommit;
  const bool holdsStartValue = playbackOf(track) == TrackPlayback::HeldThroughDelay;
  const CFTimeInterval origin = calculateMediaTimeFromSlowAnimationsTimestamp(request_.originTimestampMs / 1000.0);
  const CFTimeInterval delay = calculateMediaDurationFromSlowAnimationsDuration(track.delayMs / 1000.0);
  // The layer clock can differ from the media clock when an ancestor changes speed or time offset.
  const CFTimeInterval layerOrigin = [layer_ convertTime:origin fromLayer:nil];
  const CFTimeInterval duration =
      holdsStartValue ? delay : calculateMediaDurationFromSlowAnimationsDuration(track.durationMs / 1000.0);

  CAAnimation *animation = makeStillAnimation(track);
  if (animation == nil) {
    const auto members = makeMembers(track, startValue);
    if (members.size() == 1) {
      animation = makePropertyAnimation(members.front(), duration);
    } else {
      NSMutableArray<CAAnimation *> *animations = [NSMutableArray arrayWithCapacity:members.size()];
      for (const auto &member : members) {
        CAPropertyAnimation *memberAnimation = makePropertyAnimation(member, duration);
        memberAnimation.fillMode = kCAFillModeBoth;
        [animations addObject:memberAnimation];
      }
      CAAnimationGroup *group = [CAAnimationGroup animation];
      group.animations = animations;
      animation = group;
    }
  }
  animation.duration = duration;
  animation.beginTime = holdsStartValue ? layerOrigin : layerOrigin + delay;
  animation.fillMode = holdsEndValue ? kCAFillModeBoth : kCAFillModeBackwards;
  animation.removedOnCompletion = !holdsEndValue;
  return animation;
}

/// Nil unless a layout track keeps its value, and a size track keeps the mounted size. A size then needs no
/// position offset. A position keeps its offset from the model.
CABasicAnimation *CoreAnimationMountedAnimation::makeStillAnimation(const AnimationTrack &track) const
{
  const auto value = stillValueOf(track);
  if (!value || request_.handle.owner != AnimationOwner::Layout) {
    return nil;
  }
  NSString *keyPath = keyPathForTarget(track.target);
  const double model = [[layer_ valueForKeyPath:keyPath] doubleValue];
  const bool isSize = isSizeTarget(track.target);
  if (isSize && *value != model) {
    return nil;
  }
  CABasicAnimation *animation = [CABasicAnimation animationWithKeyPath:keyPath];
  animation.fromValue = @(isSize ? *value : *value - model);
  animation.toValue = animation.fromValue;
  animation.additive = !isSize;
  return animation;
}

std::vector<TrackMember> CoreAnimationMountedAnimation::makeMembers(const AnimationTrack &track, id startValue) const
{
  const bool holdsStartValue = playbackOf(track) == TrackPlayback::HeldThroughDelay;
  if (const auto *body = std::get_if<TransformTimelines>(&track.body)) {
    return makeTransformMembers(*body, holdsStartValue);
  }
  react_native_assert(
      (std::holds_alternative<AnimationValue>(std::get<ValueTimeline>(track.body).start) ||
       !(isSizeTarget(track.target) || track.target == AnimationTarget::PositionX ||
         track.target == AnimationTarget::PositionY)) &&
      "a track that plays as an offset needs an explicit start");
  const auto objectOf = [holdsStartValue, startValue](const AnimationValue &value) -> id {
    return holdsStartValue ? startValue : objectFromValue(value);
  };
  return makeValueMembers(
      track.target,
      {.keyPath = keyPathForTarget(track.target),
       .curve = curveOf(std::get<ValueTimeline>(track.body).segments, startValue, objectOf)});
}

/// A position plays as an offset from the model, because a value animation hides the animations of its key
/// path that begin before it. A size moves the position by half of its offset, so the frame origin stays.
std::vector<TrackMember> CoreAnimationMountedAnimation::makeValueMembers(
    const AnimationTarget target,
    const TrackMember &member) const
{
  const auto model = [this, &member] {
    return [[layer_ valueForKeyPath:member.keyPath] doubleValue];
  };
  switch (target) {
    case AnimationTarget::PositionX:
    case AnimationTarget::PositionY:
      return {makeOffsetMember(member, member.keyPath, model(), 1)};
    case AnimationTarget::Width:
    case AnimationTarget::Height: {
      NSString *positionKeyPath =
          keyPathForTarget(target == AnimationTarget::Width ? AnimationTarget::PositionX : AnimationTarget::PositionY);
      return {member, makeOffsetMember(member, positionKeyPath, model(), 0.5)};
    }
    default:
      return {member};
  }
}

} // namespace

std::shared_ptr<NativeAnimationPlatform> makeCoreAnimationPlatform(RCTSurfacePresenter *surfacePresenter)
{
  return std::make_shared<CoreAnimationPlatform>(surfacePresenter);
}

} // namespace reanimated::native_animation
