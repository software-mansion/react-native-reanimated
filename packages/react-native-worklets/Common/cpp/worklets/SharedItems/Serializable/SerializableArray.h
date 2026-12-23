#pragma once

#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/Serializable.h>

#include <memory>
#include <utility>
#include <vector>

namespace worklets {

class SerializableArray : public Serializable {
 public:
  SerializableArray(facebook::jsi::Runtime &rt, const facebook::jsi::Array &array);

  explicit SerializableArray(std::vector<std::shared_ptr<Serializable>> &&data)
      : Serializable(ValueType::ArrayType), data_(std::move(data)) {}

  SerializableArray(facebook::jsi::Runtime &, std::vector<std::shared_ptr<Serializable>> &&data)
      : Serializable(ValueType::ArrayType), data_(std::move(data)) {}

  facebook::jsi::Value toJSValue(facebook::jsi::Runtime &rt) override;

  std::vector<facebook::jsi::Value> getJSIValueArr(facebook::jsi::Runtime &rt) {
    std::vector<facebook::jsi::Value> args;
    args.reserve(data_.size());
    for (const auto &item : data_) {
      args.push_back(item->toJSValue(rt));
    }
    return args;
  }

  [[nodiscard]] const std::vector<std::shared_ptr<Serializable>> &getList() const {
    return data_;
  }

 protected:
  std::vector<std::shared_ptr<Serializable>> data_;
};

facebook::jsi::Value
makeSerializableArray(facebook::jsi::Runtime &rt, const facebook::jsi::Array &array, bool shouldRetainRemote);

} // namespace worklets
