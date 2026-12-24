#include <reanimated/Compat/ReactNativeDebug.h>
#include <reanimated/LayoutAnimations/LayoutAnimationsUtils.h>
#include <reanimated/LayoutAnimations/NativeLayoutTracks.h>
#include <reanimated/Tools/ReanimatedSystraceSection.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace reanimated {

using namespace facebook;
using namespace native_animation;

namespace {

/// How one layout animation key maps to a native target of the view.
struct LeafKey {
  const char *name;
  AnimationTarget target;
};

constexpr std::array LEAF_KEYS{
    LeafKey{"originX", AnimationTarget::PositionX},
    LeafKey{"originY", AnimationTarget::PositionY},
    LeafKey{"width", AnimationTarget::Width},
    LeafKey{"height", AnimationTarget::Height},
    LeafKey{"opacity", AnimationTarget::Opacity},
    LeafKey{"transform", AnimationTarget::Transform},
};

struct OperationName {
  const char *name;
  TransformOperationKind kind;
};

constexpr std::array OPERATION_NAMES{
    OperationName{"translateX", TransformOperationKind::TranslateX},
    OperationName{"translateY", TransformOperationKind::TranslateY},
    OperationName{"scale", TransformOperationKind::Scale},
    OperationName{"scaleX", TransformOperationKind::ScaleX},
    OperationName{"scaleY", TransformOperationKind::ScaleY},
    OperationName{"rotateX", TransformOperationKind::RotateX},
    OperationName{"rotateY", TransformOperationKind::RotateY},
    OperationName{"rotateZ", TransformOperationKind::RotateZ},
    OperationName{"rotate", TransformOperationKind::RotateZ},
    OperationName{"perspective", TransformOperationKind::Perspective},
};

/// The fields that each leaf and each segment of a build summary has.
struct SummaryFields {
  explicit SummaryFields(jsi::Runtime &rt)
      : key(jsi::PropNameID::forAscii(rt, "key")),
        initialValue(jsi::PropNameID::forAscii(rt, "initialValue")),
        continuesLiveLeaf(jsi::PropNameID::forAscii(rt, "continuesLiveLeaf")),
        track(jsi::PropNameID::forAscii(rt, "track")),
        kind(jsi::PropNameID::forAscii(rt, "kind")),
        delayMs(jsi::PropNameID::forAscii(rt, "delayMs")),
        durationMs(jsi::PropNameID::forAscii(rt, "durationMs")),
        segments(jsi::PropNameID::forAscii(rt, "segments")),
        endOffset(jsi::PropNameID::forAscii(rt, "endOffset")),
        endValue(jsi::PropNameID::forAscii(rt, "endValue")),
        cubicBezier(jsi::PropNameID::forAscii(rt, "cubicBezier")),
        spring(jsi::PropNameID::forAscii(rt, "spring")) {}

  const jsi::PropNameID key;
  const jsi::PropNameID initialValue;
  const jsi::PropNameID continuesLiveLeaf;
  const jsi::PropNameID track;
  const jsi::PropNameID kind;
  const jsi::PropNameID delayMs;
  const jsi::PropNameID durationMs;
  const jsi::PropNameID segments;
  const jsi::PropNameID endOffset;
  const jsi::PropNameID endValue;
  const jsi::PropNameID cubicBezier;
  const jsi::PropNameID spring;
};

bool isViewProp(const AnimationTarget target) {
  return target == AnimationTarget::Opacity || target == AnimationTarget::Transform;
}

std::variant<AnimationTarget, UnsupportedTargetCause> leafTarget(const std::string &key, const ShadowView &after) {
  const auto entry = std::ranges::find_if(LEAF_KEYS, [&key](const LeafKey &leafKey) { return key == leafKey.name; });
  if (entry == LEAF_KEYS.end()) {
    return UnsupportedTargetCause::UnknownKey;
  }
  if (isViewProp(entry->target) && !isViewKind(after)) {
    return UnsupportedTargetCause::NotViewKind;
  }
  return entry->target;
}

/// The refusal of a build summary whose animation exceeds a limit.
std::optional<NativeLayoutRefusal> limitRefusal(jsi::Runtime &rt, const jsi::Object &buildSummary) {
  const auto name = buildSummary.getProperty(rt, "exceededLimit");
  if (name.isNull()) {
    return std::nullopt;
  }
  const auto nameText = name.asString(rt).utf8(rt);
  const auto limit = std::ranges::find_if(
      NATIVE_LAYOUT_LIMITS, [&nameText](const NativeLayoutLimit &each) { return nameText == each.name; });
  if (limit == NATIVE_LAYOUT_LIMITS.end()) {
    react_native_assert(false && "a build summary names a limit that the native route does not have");
    return TrackBuildFailure::ResourceLimit;
  }
  return limit->cause;
}

const char *leafKey(const AnimationTarget target) {
  const auto entry = std::ranges::find(LEAF_KEYS, target, &LeafKey::target);
  react_native_assert(entry != LEAF_KEYS.end() && "a layout track has a target with no leaf key");
  return entry->name;
}

/// The model value of a scalar target is the key value plus this offset.
double modelOffset(const AnimationTarget target, const ShadowView &view) {
  const auto &size = view.layoutMetrics.frame.size;
  switch (target) {
    case AnimationTarget::PositionX:
      return size.width / 2;
    case AnimationTarget::PositionY:
      return size.height / 2;
    default:
      return 0;
  }
}

/// Not a number when the value is not a number, so that the track validation refuses it.
double numberOf(const jsi::Value &value) {
  return value.isNumber() ? value.getNumber() : std::nan("");
}

/// Empty when the value is not a string, so that no key and no kind matches it.
std::string textOf(jsi::Runtime &rt, const jsi::Value &value) {
  return value.isString() ? value.getString(rt).utf8(rt) : std::string{};
}

std::optional<jsi::Array> arrayOf(jsi::Runtime &rt, const jsi::Value &value) {
  if (!value.isObject()) {
    return std::nullopt;
  }
  auto object = value.getObject(rt);
  return object.isArray(rt) ? std::optional(std::move(object).getArray(rt)) : std::nullopt;
}

/// Not a valid spring, so that the track validation refuses it.
SpringTiming invalidSpring() {
  return {.decay = std::nan(""), .frequency = std::nan(""), .initialVelocity = std::nan("")};
}

/// Not a valid curve, so that the track validation refuses it.
CubicBezierTiming invalidCubicBezier() {
  return {std::nan(""), std::nan(""), std::nan(""), std::nan("")};
}

/// Fields of a wrong form are not numbers, so that the track validation refuses them.
SpringTiming springOf(jsi::Runtime &rt, const jsi::Value &spring) {
  if (!spring.isObject()) {
    return invalidSpring();
  }
  const auto fields = spring.getObject(rt);
  return {
      .decay = numberOf(fields.getProperty(rt, "decay")),
      .frequency = numberOf(fields.getProperty(rt, "frequency")),
      .initialVelocity = numberOf(fields.getProperty(rt, "initialVelocity"))};
}

CubicBezierTiming cubicBezierOf(jsi::Runtime &rt, const jsi::Value &cubicBezier) {
  if (!cubicBezier.isObject() || !cubicBezier.getObject(rt).isArray(rt)) {
    return invalidCubicBezier();
  }
  const auto controlPoints = cubicBezier.getObject(rt).getArray(rt);
  if (controlPoints.size(rt) != 4) {
    return invalidCubicBezier();
  }
  const auto controlPoint = [&](const size_t index) {
    return numberOf(controlPoints.getValueAtIndex(rt, index));
  };
  return {controlPoint(0), controlPoint(1), controlPoint(2), controlPoint(3)};
}

/// A segment with no control points and no spring is linear. Control points of a wrong form, and a segment with
/// control points and a spring, are not numbers, so that the track validation refuses them.
AnimationTiming segmentEasing(jsi::Runtime &rt, const jsi::Object &segment, const SummaryFields &fields) {
  const auto cubicBezier = segment.getProperty(rt, fields.cubicBezier);
  const auto spring = segment.getProperty(rt, fields.spring);
  if (!spring.isUndefined()) {
    return cubicBezier.isUndefined() ? springOf(rt, spring) : invalidSpring();
  }
  if (cubicBezier.isUndefined()) {
    return LinearTiming{};
  }
  return cubicBezierOf(rt, cubicBezier);
}

std::optional<TransformOperationKind>
operationKind(jsi::Runtime &rt, const jsi::Value &operation, const SummaryFields &fields) {
  if (!operation.isObject()) {
    return std::nullopt;
  }
  const auto kind = textOf(rt, operation.getObject(rt).getProperty(rt, fields.kind));
  const auto name = std::ranges::find_if(
      OPERATION_NAMES, [&kind](const OperationName &operationName) { return kind == operationName.name; });
  return name == OPERATION_NAMES.end() ? std::nullopt : std::optional(name->kind);
}

/// True when the initial value of the build summary is a number, or for a `transform` leaf a list of operations
/// that each have a native kind.
bool hasNativeForm(
    jsi::Runtime &rt,
    const jsi::Value &initialValue,
    const AnimationTarget target,
    const SummaryFields &fields) {
  if (target != AnimationTarget::Transform) {
    return initialValue.isNumber();
  }
  const auto operations = arrayOf(rt, initialValue);
  if (!operations) {
    return false;
  }
  for (size_t index = 0; index < operations->size(rt); ++index) {
    if (!operationKind(rt, operations->getValueAtIndex(rt, index), fields)) {
      return false;
    }
  }
  return true;
}

/// The segments of a timeline of numbers of the build summary. `valueOf` gives the native value of a number.
/// Segments of a wrong form give no segments, so that the track validation refuses them.
template <typename Value, typename ValueOf>
std::vector<TimelineSegment<Value>>
makeSegments(jsi::Runtime &rt, const jsi::Object &timeline, const SummaryFields &fields, const ValueOf &valueOf) {
  const auto leafSegments = arrayOf(rt, timeline.getProperty(rt, fields.segments));
  if (!leafSegments) {
    return {};
  }
  const auto count = leafSegments->size(rt);
  std::vector<TimelineSegment<Value>> segments;
  segments.reserve(count);
  for (size_t index = 0; index < count; ++index) {
    const auto leafSegmentValue = leafSegments->getValueAtIndex(rt, index);
    if (!leafSegmentValue.isObject()) {
      return {};
    }
    const auto leafSegment = leafSegmentValue.getObject(rt);
    segments.push_back(
        {.endOffset = numberOf(leafSegment.getProperty(rt, fields.endOffset)),
         .endValue = valueOf(numberOf(leafSegment.getProperty(rt, fields.endValue))),
         .timingFromPrevious = segmentEasing(rt, leafSegment, fields)});
  }
  return segments;
}

std::variant<TrackBody, TrackBuildFailure>
makeTransformBody(jsi::Runtime &rt, const jsi::Object &leafTrack, const SummaryFields &fields) {
  const auto leafOperations = arrayOf(rt, leafTrack.getProperty(rt, "operations"));
  if (!leafOperations) {
    return TrackBuildFailure::UnsupportedValue;
  }
  const auto count = leafOperations->size(rt);
  TransformTimelines body;
  body.operations.reserve(count);
  for (size_t index = 0; index < count; ++index) {
    const auto leafOperationValue = leafOperations->getValueAtIndex(rt, index);
    const auto kind = operationKind(rt, leafOperationValue, fields);
    if (!kind) {
      return TrackBuildFailure::UnsupportedValue;
    }
    const auto leafOperation = leafOperationValue.getObject(rt);
    body.operations.push_back(
        {.kind = *kind,
         .start = numberOf(leafOperation.getProperty(rt, "start")),
         .segments = makeSegments<double>(rt, leafOperation, fields, [](const double value) { return value; })});
  }
  return body;
}

/// The value body of a scalar leaf on the view that the commit leaves.
TrackBody makeValueBody(
    jsi::Runtime &rt,
    const jsi::Object &leafTrack,
    const jsi::Value &initialValue,
    const AnimationTarget target,
    const ShadowView &after,
    const SummaryFields &fields) {
  const auto nativeValue = [offset = modelOffset(target, after)](const double value) {
    return AnimationValue{value + offset};
  };
  return ValueTimeline{
      .start = nativeValue(numberOf(initialValue)),
      .segments = makeSegments<AnimationValue>(rt, leafTrack, fields, nativeValue),
  };
}

std::variant<AnimationTrack, NativeLayoutRefusal> makeTrack(
    jsi::Runtime &rt,
    const jsi::Object &leaf,
    const SummaryFields &fields,
    const ShadowView &after,
    const NativeAnimationHost &host,
    const EndpointPolicy endpointPolicy) {
  const auto leafTargetOrCause = leafTarget(textOf(rt, leaf.getProperty(rt, fields.key)), after);
  if (const auto *cause = std::get_if<UnsupportedTargetCause>(&leafTargetOrCause)) {
    return *cause;
  }
  const auto target = std::get<AnimationTarget>(leafTargetOrCause);
  const auto initialValue = leaf.getProperty(rt, fields.initialValue);
  if (!hasNativeForm(rt, initialValue, target, fields)) {
    return TrackBuildFailure::UnsupportedValue;
  }
  const auto leafTrackValue = leaf.getProperty(rt, fields.track);
  if (!leafTrackValue.isObject()) {
    return leaf.getProperty(rt, "hasPhaseOfNoDuration").isBool() ? TrackBuildFailure::UnsupportedTrackForm
                                                                 : TrackBuildFailure::UnsupportedTiming;
  }
  const auto leafTrack = leafTrackValue.asObject(rt);
  auto body = textOf(rt, leafTrack.getProperty(rt, fields.kind)) == "transform"
      ? makeTransformBody(rt, leafTrack, fields)
      : std::variant<TrackBody, TrackBuildFailure>(makeValueBody(rt, leafTrack, initialValue, target, after, fields));
  if (const auto *failure = std::get_if<TrackBuildFailure>(&body)) {
    return *failure;
  }
  AnimationTrack track{
      .target = target,
      .body = std::get<TrackBody>(std::move(body)),
      .delayMs = numberOf(leafTrack.getProperty(rt, fields.delayMs)),
      .durationMs = numberOf(leafTrack.getProperty(rt, fields.durationMs)),
      .endpointPolicy = endpointPolicy,
  };
  if (const auto failure = validateTrack(track)) {
    return *failure;
  }
  if (const auto cause = host.unsupportedTargetCause(track, after)) {
    return *cause;
  }
  if (endpointPolicy == EndpointPolicy::HoldWithoutCommit) {
    // The host has no playback of its own for a held track with no duration.
    return track.durationMs == 0
        ? std::variant<AnimationTrack, NativeLayoutRefusal>(TrackBuildFailure::UnsupportedTrackForm)
        : track;
  }
  if (!endsAtMountedValue(track, after, host)) {
    return TrackBuildFailure::EndpointMismatch;
  }
  return track;
}

} // namespace

TrackBuildFailure failureOf(const NativeLayoutRefusal &refusal) {
  struct FailureVisitor {
    TrackBuildFailure operator()(const TrackBuildFailure failure) const {
      return failure;
    }
    TrackBuildFailure operator()(UnsupportedTargetCause /*cause*/) const {
      return TrackBuildFailure::UnsupportedTarget;
    }
    TrackBuildFailure operator()(ResourceLimitCause /*cause*/) const {
      return TrackBuildFailure::ResourceLimit;
    }
  };
  return std::visit(FailureVisitor{}, refusal);
}

LeafValue leafValue(const AnimationTarget target, const ShadowView &view) {
  const auto &frame = view.layoutMetrics.frame;
  switch (target) {
    case AnimationTarget::PositionX:
      return frame.origin.x;
    case AnimationTarget::PositionY:
      return frame.origin.y;
    case AnimationTarget::Width:
      return frame.size.width;
    case AnimationTarget::Height:
      return frame.size.height;
    case AnimationTarget::Opacity:
      return getViewProps(view).opacity;
    case AnimationTarget::Transform:
      return getViewProps(view).resolveTransform(view.layoutMetrics);
    default:
      react_native_assert(false && "a layout track has a target with no leaf key");
      return 0.0;
  }
}

bool endsAtMountedValue(const AnimationTrack &track, const ShadowView &view, const NativeAnimationHost &host) {
  const auto mounted = leafValue(track.target, view);
  if (const auto *body = std::get_if<TransformTimelines>(&track.body)) {
    return host.endsAtMountedTransform(matrixOf(endpointsOf(*body).end), std::get<facebook::react::Transform>(mounted));
  }
  const auto &end = std::get<ValueTimeline>(track.body).segments.back().endValue;
  const auto endKeyValue = std::get<double>(end) - modelOffset(track.target, view);
  return std::abs(endKeyValue - std::get<double>(mounted)) <= ENDPOINT_TOLERANCE;
}

LiveLayoutLeaves liveLayoutLeaves(const std::vector<TrackKey> &tracks) {
  LiveLayoutLeaves leaves;
  leaves.reserve(tracks.size());
  for (const auto &track : tracks) {
    leaves.push_back({track.handle.generation, leafKey(track.target)});
  }
  return leaves;
}

std::vector<std::string> overwrittenLeafKeys(
    const std::vector<AnimationTrack> &tracks,
    const ShadowView &view,
    const NativeAnimationHost &host) {
  std::vector<std::string> keys;
  for (const auto &track : tracks) {
    if (!endsAtMountedValue(track, view, host)) {
      keys.emplace_back(leafKey(track.target));
    }
  }
  return keys;
}

LiveLeafValues liveLeafValues(jsi::Runtime &rt, const jsi::Object &leafValues) {
  const auto valueOf = [&](const AnimationTarget target) -> std::optional<double> {
    const auto value = leafValues.getProperty(rt, leafKey(target));
    return value.isNumber() ? std::optional(value.getNumber()) : std::nullopt;
  };
  const auto transform = leafValues.getProperty(rt, leafKey(AnimationTarget::Transform));
  return {
      .originX = valueOf(AnimationTarget::PositionX),
      .originY = valueOf(AnimationTarget::PositionY),
      .width = valueOf(AnimationTarget::Width),
      .height = valueOf(AnimationTarget::Height),
      .opacity = valueOf(AnimationTarget::Opacity),
      .transform = transform.isObject() ? std::optional(jsi::dynamicFromValue(rt, transform)) : std::nullopt};
}

std::optional<NativeLayoutRefusal> nativeLayoutSummaryRefusal(jsi::Runtime &rt, const jsi::Object &buildSummary) {
  if (const auto refusal = limitRefusal(rt, buildSummary)) {
    return refusal;
  }
  const auto refusedTarget = buildSummary.getProperty(rt, "refusedTarget");
  if (!refusedTarget.isNull()) {
    react_native_assert(refusedTarget.asString(rt).utf8(rt) == "NonPlanarTransform");
    return UnsupportedTargetCause::NonPlanarTransform;
  }
  if (buildSummary.getProperty(rt, "leaves").asObject(rt).asArray(rt).size(rt) == 0 ||
      buildSummary.getProperty(rt, "hasInitialOnlyKeys").asBool() ||
      buildSummary.getProperty(rt, "jumpsAfterDelay").asBool()) {
    return TrackBuildFailure::UnsupportedTrackForm;
  }
  return std::nullopt;
}

std::variant<NativeLayoutTracks, NativeLayoutRefusal> makeNativeLayoutTracks(
    jsi::Runtime &rt,
    const jsi::Object &buildSummary,
    const ShadowView &after,
    const NativeAnimationHost &host,
    const EndpointPolicy endpointPolicy) {
  ReanimatedSystraceSection section("makeNativeLayoutTracks");
  const auto leaves = buildSummary.getProperty(rt, "leaves").asObject(rt).asArray(rt);
  const auto leafCount = leaves.size(rt);
  const SummaryFields fields(rt);

  NativeLayoutTracks result{
      buildSummary.getProperty(rt, "originMs").asNumber(),
      buildSummary.getProperty(rt, "nativeFrameLagMs").asNumber(),
      {}};
  result.tracks.reserve(leafCount);
  for (size_t index = 0; index < leafCount; ++index) {
    const auto leaf = leaves.getValueAtIndex(rt, index).asObject(rt);
    auto track = makeTrack(rt, leaf, fields, after, host, endpointPolicy);
    if (const auto *refusal = std::get_if<NativeLayoutRefusal>(&track)) {
      return *refusal;
    }
    if (!leaf.getProperty(rt, fields.continuesLiveLeaf).asBool()) {
      result.tracks.push_back(std::get<AnimationTrack>(std::move(track)));
    }
  }
  if (buildSummary.getProperty(rt, "needsFrameDriver").asBool() || result.tracks.empty()) {
    return TrackBuildFailure::UnsupportedContinuation;
  }
  return result;
}

} // namespace reanimated
