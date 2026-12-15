#pragma once

#include <reanimated/NativeAnimations/NativeAnimationIdentity.h>

#include <reanimated/Compat/ReactNativeGraphics.h>
#include <reanimated/Compat/ReactNativeView.h>

#include <array>
#include <cstddef>
#include <variant>
#include <vector>

namespace reanimated::native_animation {

struct AnimationPoint {
  double x{0};
  double y{0};
};

struct AnimationSize {
  double width{0};
  double height{0};
};

/// Channels are in the range [0, 1].
struct AnimationColor {
  double red{0};
  double green{0};
  double blue{0};
  double alpha{0};
};

enum class TransformOperationKind : uint8_t {
  TranslateX,
  TranslateY,
  /// One factor for the three axes.
  Scale,
  ScaleX,
  ScaleY,
  RotateX,
  RotateY,
  RotateZ,
  Perspective,
};

/// A translation and a perspective are in points. A rotation is in radians and keeps its turns.
struct AnimationTransformOperation {
  TransformOperationKind kind;
  double value{0};
};

/// The operations of a style transform in the order of its array, at one time.
struct AnimationTransform {
  std::vector<AnimationTransformOperation> operations;
};

using AnimationValue = std::variant<double, AnimationPoint, AnimationSize, AnimationColor>;

/// The value that the view shows when the host admits the command.
struct CurrentVisualValue {};

/// The current visual value when the command replaces an active track on the target, else `otherwise`.
/// Only the host knows at admission if the earlier track still plays.
struct VisualValueIfInterrupting {
  AnimationValue otherwise;
};

using AnimationStart = std::variant<AnimationValue, CurrentVisualValue, VisualValueIfInterrupting>;

/// The tolerance of the semantic contract for a final host value.
inline constexpr double ENDPOINT_TOLERANCE = 0.01;

/// The tolerance for a matrix cell that is not a translation, and for an angle and a scale factor.
inline constexpr double MATRIX_CELL_TOLERANCE = 0.0001;

/// True when each component of the two values differs by at most `ENDPOINT_TOLERANCE`.
bool isSameValue(const AnimationValue &lhs, const AnimationValue &rhs);

/// True when two scalars of an operation of `kind` differ by at most `ENDPOINT_TOLERANCE` for a length, and by
/// at most `MATRIX_CELL_TOLERANCE` for an angle and a scale factor.
bool isSameOperationValue(TransformOperationKind kind, double lhs, double rhs);

/// The matrix that React Native gives a style transform with these operations and no transform origin.
facebook::react::Transform matrixOf(const AnimationTransform &transform);

/// True when the translation cells differ by at most `ENDPOINT_TOLERANCE` and each other cell by at most
/// `MATRIX_CELL_TOLERANCE`.
bool isSameMatrix(const facebook::react::Transform &lhs, const facebook::react::Transform &rhs);

/// The cells of a matrix that place a point of a flat view (z = 0) on the screen: its x, y and w.
inline constexpr std::array<size_t, 9> FLAT_VIEW_MATRIX_CELLS{0, 1, 3, 4, 5, 7, 12, 13, 15};

bool isSameFlatViewMatrix(const facebook::react::Transform &lhs, const facebook::react::Transform &rhs);

/// The cells of a matrix that a 2D affine map changes: the linear part (0, 1, 4, 5) and the translation in x
/// and y (12, 13).
inline constexpr std::array<size_t, 6> AFFINE_2D_MATRIX_CELLS{0, 1, 4, 5, 12, 13};

/// `isSameMatrix` for the cells of `AFFINE_2D_MATRIX_CELLS` only.
bool isSameAffine2DMatrix(const facebook::react::Transform &lhs, const facebook::react::Transform &rhs);

/// React Native makes the matrix of a transform origin and of a percent translation from the size at the
/// mount.
bool hasSizeDependentTransform(const facebook::react::ViewProps &viewProps);

/// No value matches the `Transform` target: its track has a timeline for each operation.
bool valueMatchesTarget(const AnimationValue &value, AnimationTarget target);
bool isFinite(const AnimationValue &value);

/// The ARGB int that React Native commits for a color, as a non-negative number.
double packedColorOf(const AnimationColor &color);

} // namespace reanimated::native_animation
