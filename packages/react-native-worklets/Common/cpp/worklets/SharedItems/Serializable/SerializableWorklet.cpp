#include <jsi/jsi.h>
#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/SharedItems/Serializable/RetainingSerializable.h>
#include <worklets/SharedItems/Serializable/SerializableScalar.h>
#include <worklets/SharedItems/Serializable/SerializableWorklet.h>
#include <worklets/WorkletRuntime/BundleCodeCache.h>

#include <algorithm>
#include <memory>
#include <string>
#include <utility>
#include <vector>

using namespace facebook;

namespace worklets {

SerializableWorklet::SerializableWorklet(jsi::Runtime &rt, const jsi::Object &worklet)
    : SerializableObject(rt, worklet) {
  valueType_ = ValueType::WorkletType;
  extractWorkletFields();
}

SerializableWorklet::SerializableWorklet(
    jsi::Runtime &,
    std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> properties)
    : SerializableObject(std::move(properties)) {
  valueType_ = ValueType::WorkletType;
  extractWorkletFields();
}

void SerializableWorklet::extractWorkletFields() {
  for (const auto &[key, value] : data_) {
    if (key == "__workletHash" && value->valueType() == ValueType::NumberType) {
      workletHash_ = std::static_pointer_cast<SerializableScalar>(value)->getNumber();
    } else if (key == "__closure" && value->valueType() != ValueType::UndefinedType) {
      closure_ = value;
    }
  }
}

jsi::Value SerializableWorklet::toJSValue(jsi::Runtime &rt) {
  if (workletHash_.has_value()) [[likely]] {
    if (auto cache = findBundleCodeCache(rt)) [[likely]] {
#ifndef NDEBUG
      if (!cache->hasCustomValueUnpacker(rt)) [[likely]]
#endif // NDEBUG
      {
        return cache->unpackWorklet(rt, *workletHash_, closure_);
      }
    }
  }

  react_native_assert(
      std::any_of(data_.cbegin(), data_.cend(), [](const auto &item) { return item.first == "__workletHash"; }) &&
      "SerializableWorklet doesn't have `__workletHash` property");
  jsi::Value obj = SerializableObject::toJSValue(rt);
  return getValueUnpacker(rt).call(rt, obj, jsi::String::createFromAscii(rt, "Worklet"));
}

jsi::Value makeSerializableWorklet(jsi::Runtime &rt, const jsi::Object &object, const bool &shouldRetainRemote) {
  std::shared_ptr<Serializable> serializable;
  if (shouldRetainRemote) {
    serializable = std::make_shared<RetainingSerializable<SerializableWorklet>>(rt, object);
  } else {
    serializable = std::make_shared<SerializableWorklet>(rt, object);
  }
  return SerializableJSRef::newNativeStateObject(rt, serializable);
}

jsi::Value makeSerializableWorklet(
    jsi::Runtime &rt,
    double workletHash,
    const std::shared_ptr<Serializable> &closure,
    const std::shared_ptr<Serializable> &initData,
    bool shouldRetainRemote) {
  std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> properties;
  properties.reserve(3);
  properties.emplace_back("__workletHash", std::make_shared<SerializableScalar>(workletHash));
  if (closure) {
    properties.emplace_back("__closure", closure);
  }
  if (initData) {
    properties.emplace_back("__initData", initData);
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
