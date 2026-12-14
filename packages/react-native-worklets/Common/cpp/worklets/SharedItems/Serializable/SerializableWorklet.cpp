#include <jsi/jsi.h>
#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/SharedItems/Serializable/RetainingSerializable.h>
#include <worklets/SharedItems/Serializable/SerializableScalar.h>
#include <worklets/SharedItems/Serializable/SerializableWorklet.h>

#include <algorithm>
#include <memory>
#include <string>
#include <utility>
#include <vector>

using namespace facebook;

namespace worklets {

jsi::Value SerializableWorklet::toJSValue(jsi::Runtime &rt) {
  react_native_assert(
      std::any_of(data_.cbegin(), data_.cend(), [](const auto &item) { return item.first == "__workletHash"; }) &&
      "SerializableWorklet doesn't have `__workletHash` property");
  jsi::Value obj = SerializableObject::toJSValue(rt);
  return getValueUnpacker(rt).call(rt, obj, jsi::String::createFromAscii(rt, "Worklet"));
}

jsi::Value createSerializableWorklet(jsi::Runtime &rt, const jsi::Object &object, const bool &shouldRetainRemote) {
  std::shared_ptr<Serializable> serializable;
  if (shouldRetainRemote) {
    serializable = std::make_shared<RetainingSerializable<SerializableWorklet>>(rt, object);
  } else {
    serializable = std::make_shared<SerializableWorklet>(rt, object);
  }
  return SerializableJSRef::newNativeStateObject(rt, serializable);
}

jsi::Value createSerializableWorklet(
    jsi::Runtime &rt,
    double workletHash,
    const std::shared_ptr<Serializable> &closure,
    const std::shared_ptr<Serializable> &initData,
    const std::shared_ptr<Serializable> &moduleId,
    bool shouldRetainRemote) {
  std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> properties;
  properties.reserve(4);
  properties.emplace_back("__workletHash", std::make_shared<SerializableScalar>(workletHash));
  if (closure) {
    properties.emplace_back("__closure", closure);
  }
  if (initData) {
    properties.emplace_back("__initData", initData);
  }
  if (moduleId) {
    properties.emplace_back("__moduleId", moduleId);
  }
  std::shared_ptr<Serializable> serializable;
  if (shouldRetainRemote) {
    serializable = std::make_shared<RetainingSerializable<SerializableWorklet>>(rt, std::move(properties));
  } else {
    serializable = std::make_shared<SerializableWorklet>(rt, std::move(properties));
  }
  return SerializableJSRef::newNativeStateObject(rt, serializable);
}

} // namespace worklets
