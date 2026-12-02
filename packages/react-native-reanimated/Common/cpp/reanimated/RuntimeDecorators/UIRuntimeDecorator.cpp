#include <reanimated/LayoutAnimations/SharedTransitionGeometry.h>
#include <reanimated/RuntimeDecorators/UIRuntimeDecorator.h>
#include <reanimated/Tools/ReaJSIUtils.h>

namespace reanimated {

namespace {
css::TransformMatrix3D::MatrixArray matrixCellsOf(jsi::Runtime &rt, const jsi::Value &matrix);
jsi::Array matrixToArray(jsi::Runtime &rt, const css::TransformMatrix3D &matrix);
} // namespace

void UIRuntimeDecorator::decorate(
    jsi::Runtime &uiRuntime,
    const ObtainPropFunction &obtainPropFunction,
    const UpdatePropsFunction &updateProps,
    const MeasureFunction &measure,
    const DispatchCommandFunction &dispatchCommand,
    const GetAnimationTimestampFunction &getAnimationTimestamp,
    const SetGestureStateFunction &setGestureState,
    const ProgressLayoutAnimationFunction &progressLayoutAnimation,
    const EndLayoutAnimationFunction &endLayoutAnimation,
    const MaybeFlushUIUpdatesQueueFunction &maybeFlushUIUpdatesQueue,
    const std::optional<worklets::RequestAnimationFrameHostFunction> &requestAnimationFrame) {

  jsi_utils::installJsiFunction(uiRuntime, "_updateProps", updateProps);
  jsi_utils::installJsiFunction(uiRuntime, "_dispatchCommand", dispatchCommand);
  jsi_utils::installJsiFunction(uiRuntime, "_measure", measure);
  jsi_utils::installJsiFunction(uiRuntime, "_getAnimationTimestamp", getAnimationTimestamp);
  jsi_utils::installJsiFunction(uiRuntime, "_notifyAboutProgress", progressLayoutAnimation);
  jsi_utils::installJsiFunction(uiRuntime, "_notifyAboutEnd", endLayoutAnimation);
  jsi_utils::installJsiFunction(uiRuntime, "_setGestureState", setGestureState);
  jsi_utils::installJsiFunction(uiRuntime, "_obtainProp", obtainPropFunction);
  jsi_utils::installJsiFunction(uiRuntime, "_maybeFlushUIUpdatesQueue", maybeFlushUIUpdatesQueue);
  jsi_utils::installJsiFunction(
      uiRuntime,
      "_interpolateSharedTransitionMatrix",
      [](jsi::Runtime &rt, const jsi::Value &start, const jsi::Value &target, const double progress) {
        const auto matrix =
            interpolateSharedTransitionMatrix(matrixCellsOf(rt, start), matrixCellsOf(rt, target), progress);
        return matrixToArray(rt, matrix);
      });
  if (requestAnimationFrame.has_value()) {
    worklets::installRequestAnimationFrame(uiRuntime, *requestAnimationFrame);
  }
}

namespace {
css::TransformMatrix3D::MatrixArray matrixCellsOf(jsi::Runtime &rt, const jsi::Value &matrix) {
  const auto array = matrix.asObject(rt).asArray(rt);
  css::TransformMatrix3D::MatrixArray cells{};
  for (size_t i = 0; i < cells.size(); ++i) {
    cells[i] = array.getValueAtIndex(rt, i).asNumber();
  }
  return cells;
}

jsi::Array matrixToArray(jsi::Runtime &rt, const css::TransformMatrix3D &matrix) {
  jsi::Array array(rt, css::TransformMatrix3D::SIZE);
  for (size_t i = 0; i < css::TransformMatrix3D::SIZE; ++i) {
    array.setValueAtIndex(rt, i, matrix[i]);
  }
  return array;
}
} // namespace

} // namespace reanimated
