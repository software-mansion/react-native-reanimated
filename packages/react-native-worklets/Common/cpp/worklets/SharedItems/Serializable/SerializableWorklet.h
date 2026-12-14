#pragma once

#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/SerializableObject.h>

#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace worklets {

class SerializableWorklet : public SerializableObject {
 public:
  SerializableWorklet(facebook::jsi::Runtime &rt, const facebook::jsi::Object &worklet)
      : SerializableObject(rt, worklet) {
    valueType_ = ValueType::WorkletType;
  }

  SerializableWorklet(
      facebook::jsi::Runtime &,
      std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> properties)
      : SerializableObject(std::move(properties)) {
    valueType_ = ValueType::WorkletType;
  }

  facebook::jsi::Value toJSValue(facebook::jsi::Runtime &rt) override;
};

facebook::jsi::Value createSerializableWorklet(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Object &object,
    const bool &shouldRetainRemote);

facebook::jsi::Value createSerializableWorklet(
    facebook::jsi::Runtime &rt,
    double workletHash,
    const std::shared_ptr<Serializable> &closure,
    const std::shared_ptr<Serializable> &initData,
    const std::shared_ptr<Serializable> &moduleId,
    bool shouldRetainRemote);

} // namespace worklets
