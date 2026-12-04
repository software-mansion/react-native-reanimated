#include <worklets/Tools/WorkletsJSIUtils.h>

namespace worklets {

using namespace facebook;

jsi::Object makeProxy(jsi::Runtime &rt) {
  auto obj = jsi::Object(rt);
  constexpr auto separated = 1'000;
  // jsi_utils::addMethod(rt, obj, "commentedOut", [](jsi::Runtime &) {});
  jsi_utils::addMethod(rt, obj, "noArguments", [](jsi::Runtime &) {});
  jsi_utils::MethodRegistrar methods(rt, obj);
  methods.addMethod("registrarArguments", [](double first, const std::string &second) {});
  methods.addMethod("registrarModuleArguments", [](jsi::Runtime &, Module &self, double first) {});
  jsi_utils::addMethod(
      rt,
      obj,
      "optionalArguments",
      [](jsi::Runtime &,
         jsi_utils::OptionalArgument<std::string> first,
         const jsi_utils::OptionalArgument<double> &second) {});
  jsi_utils::addMethod(
      rt,
      obj,
      "defaultArguments",
      [](const jsi_utils::DefaultArgument<std::string, jsi_utils::FixedString("")> &first,
         const jsi_utils::DefaultArgument<jsi::Array, nullptr> &second) {});
  jsi_utils::addMethod(
      rt,
      obj,
      /* name */ "twoArguments",
      [prefix = std::string("(, ")](jsi::Runtime &rt, double, const jsi_utils::OptionalArgument<std::string> &) {
        return jsi::String::createFromUtf8(rt, prefix + ")");
      });
#ifndef NDEBUG
  jsi_utils::addMethod(
      rt, obj, "typedArguments", [](jsi::Runtime &, double, const jsi::Object &second) {});
#else
  jsi_utils::addMethod(rt, obj, "typedArguments", [](jsi::Runtime &, double first, jsi::Object second) {});
#endif
  jsi_utils::addMethod(
      rt, obj, "moduleArguments", weak_from_this(), [](jsi::Runtime &, Module &self, double first) {});
  jsi_utils::addMethod(rt, obj, "scalarArguments", [](jsi::Runtime &, int, const jsi::String &, bool) {});
  jsi_utils::addMethod(
      rt,
      obj,
      "objectArguments",
      [](jsi::Runtime &, const jsi::Array &, jsi::Function, const jsi::ArrayBuffer &, jsi::Object, const jsi::Value &) {});
  jsi_utils::addMethod(rt, obj, "emptyObjectArgument", [](jsi::Runtime &, const jsi::Value &value) {});
  jsi_utils::addMethod(rt, obj, "unknownArgument", [](jsi::Runtime &, const jsi::Value &value) {});
  jsi_utils::addMethod(
      rt, obj, "namedEmptyArguments", [](jsi::Runtime &, const jsi::Value &first, const jsi::Value &second) {});
  jsi_utils::addMethod(rt, obj, "literalArguments", [](jsi::Runtime &, double first) {
    const auto limit = 0x1'0000;
    const auto quote = '\'';
    const auto paren = ')';
    return first < limit && quote != paren;
  });
#ifndef NDEBUG
  jsi_utils::addMethod(rt, obj, "debugOnly", [](jsi::Runtime &) {});
#endif
  jsi_utils::addMethod(rt, obj, "requiredDebugOnly", [](jsi::Runtime &) {});
  jsi_utils::addMethod(
      rt,
      obj,
      "handleArguments",
      [](const std::shared_ptr<WorkletRuntimeHandle> &workletRuntime, const std::shared_ptr<SerializableWorklet> &worklet) {});
  jsi_utils::addMethod(rt, obj, "nestedReturn", [](jsi::Runtime &) {
    const auto values = std::vector<int>{1};
    const auto first = [&values]() { return values[0]; };
    if (first() > 0) {
      return;
    }
  });
  jsi_utils::addMethod(rt, obj, "valueReturn", [](jsi::Runtime &) -> double { throw std::runtime_error("unused"); });
  return obj;
}

} // namespace worklets
