#include <jsi/jsi.h>
#include <worklets/WorkletRuntime/WorkletRuntime.h>
#include <worklets/WorkletRuntime/WorkletRuntimeHandle.h>

#include <memory>
#include <string>
#include <vector>

namespace worklets {

WorkletRuntimeHandle::WorkletRuntimeHandle(const std::shared_ptr<WorkletRuntime> &workletRuntime)
    : runtimeId_(workletRuntime->getRuntimeId()),
      name_(workletRuntime->getRuntimeName()),
      weakRuntime_(workletRuntime),
      strongRuntime_(workletRuntime) {}

jsi::Value WorkletRuntimeHandle::get(jsi::Runtime &rt, const jsi::PropNameID &propName) {
  auto name = propName.utf8(rt);
  if (name == "toString") {
    return jsi::Function::createFromHostFunction(
        rt,
        propName,
        0,
        [name = name_](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *, size_t) -> jsi::Value {
          return jsi::String::createFromUtf8(rt, "[WorkletRuntime \"" + name + "\"]");
        });
  }
  if (name == "name") {
    return jsi::String::createFromUtf8(rt, name_);
  }
  if (name == "runtimeId") {
    return jsi::Value(static_cast<double>(runtimeId_));
  }
  return jsi::Value::undefined();
}

std::vector<jsi::PropNameID> WorkletRuntimeHandle::getPropertyNames(jsi::Runtime &rt) {
  std::vector<jsi::PropNameID> result;
  result.push_back(jsi::PropNameID::forUtf8(rt, "toString"));
  result.push_back(jsi::PropNameID::forUtf8(rt, "name"));
  result.push_back(jsi::PropNameID::forUtf8(rt, "runtimeId"));
  return result;
}

} // namespace worklets
