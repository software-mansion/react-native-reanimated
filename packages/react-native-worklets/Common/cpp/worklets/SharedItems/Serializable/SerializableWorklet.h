#pragma once

#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/SerializableObject.h>

#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace worklets {

class SerializableWorklet : public SerializableObject {
 public:
  SerializableWorklet(facebook::jsi::Runtime &rt, const facebook::jsi::Object &worklet);

  SerializableWorklet(
      facebook::jsi::Runtime &rt,
      std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> properties);

  facebook::jsi::Value toJSValue(facebook::jsi::Runtime &rt) override;

 private:
  void extractWorkletFields();

  std::optional<double> workletHash_;
  std::shared_ptr<Serializable> closure_;
};

facebook::jsi::Value makeSerializableWorklet(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Object &object,
    const bool &shouldRetainRemote);

facebook::jsi::Value makeSerializableWorklet(
    facebook::jsi::Runtime &rt,
    double workletHash,
    const std::shared_ptr<Serializable> &closure,
    const std::shared_ptr<Serializable> &initData,
    bool shouldRetainRemote);

} // namespace worklets
