#include <worklets/Tools/WorkletsJSIUtils.h>

namespace worklets {

using namespace facebook;

jsi::Object makeProxy(jsi::Runtime &rt) {
  auto obj = jsi::Object(rt);
#ifndef NDEBUG
  jsi_utils::addMethod(rt, obj, "twoArguments", [](jsi::Runtime &, double first) {});
#else
  jsi_utils::addMethod(rt, obj, "twoArguments", [](jsi::Runtime &, double first, const std::string &second) {});
#endif
  jsi_utils::addMethod(rt, obj, "undeclared", [](jsi::Runtime &) {});
  jsi_utils::addMethod(rt, obj, "emptyObjectArgument", [](jsi::Runtime &, const jsi::Object &value) {});
  jsi_utils::addMethod(rt, obj, "unknownArgument", [](jsi::Runtime &, double value) {});
  jsi_utils::addMethod(
      rt, obj, "namedEmptyArguments", [](jsi::Runtime &, const jsi::Object &first, const jsi::Object &second) {});
  jsi_utils::addMethod(rt, obj, "literalArguments", [](jsi::Runtime &, bool first) {
    const auto limit = 1'000;
    const auto bracket = '(';
    return limit > 0 && bracket == '(';
  });
  jsi_utils::MethodRegistrar methods(rt, obj);
  methods.addMethod("registrarArguments", [](jsi::Runtime &, bool first, const std::string &second) {});
  methods.addMethod("registrarModuleArguments", [](jsi::Runtime &, Module &self, bool first) {});
  jsi_utils::addMethod(
      rt,
      obj,
      "optionalArguments",
      [](jsi::Runtime &, const std::string &first, const jsi_utils::OptionalArgument<bool> &second) {});
  jsi_utils::addMethod(
      rt, obj, "defaultArguments", [](const jsi_utils::DefaultArgument<double, 0> &first, const jsi::Array &second) {});
  jsi_utils::addMethod(rt, obj, "typedArguments", [](jsi::Runtime &, double first) {});
  jsi_utils::addMethod(
      rt, obj, "moduleArguments", weak_from_this(), [](jsi::Runtime &, Module &self, double first, bool second) {});
  jsi_utils::addMethod(
      rt, obj, "scalarArguments", [](jsi::Runtime &, bool first, double second, const std::string &third) {});
  jsi_utils::addMethod(
      rt,
      obj,
      "objectArguments",
      [](jsi::Runtime &, jsi::Function array, jsi::Array callback, jsi::Object buffer, jsi::ArrayBuffer value, Custom anything) {});
#ifndef NDEBUG
  jsi_utils::addMethod(rt, obj, "debugOnly", [](jsi::Runtime &) {});
#else
  jsi_utils::addMethod(rt, obj, "debugOnly", [](jsi::Runtime &) {});
#endif
#if DEBUG_ONLY
  jsi_utils::addMethod(rt, obj, "requiredDebugOnly", [](jsi::Runtime &) {});
#endif
  jsi_utils::addMethod(
      rt,
      obj,
      "handleArguments",
      [](const std::shared_ptr<SerializableWorklet> &worklet, const std::shared_ptr<WorkletRuntimeHandle> &workletRuntime) {});
  jsi_utils::addMethod(rt, obj, "nestedReturn", [](jsi::Runtime &) { return 1; });
  jsi_utils::addMethod(rt, obj, "valueReturn", [](jsi::Runtime &) {});
  return obj;
}

} // namespace worklets
