#pragma once

#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/Serializable.h>

#include <cstddef>
#include <memory>
#include <string>
#include <utility>
#include <vector>

namespace worklets {

class SerializableObject : public Serializable {
 public:
  SerializableObject(facebook::jsi::Runtime &rt, const facebook::jsi::Object &object);

  SerializableObject(
      facebook::jsi::Runtime &rt,
      const facebook::jsi::Object &object,
      const facebook::jsi::Value &nativeStateSource);

  facebook::jsi::Value toJSValue(facebook::jsi::Runtime &rt) override;

  size_t externalMemorySize() const noexcept {
    size_t bytes = data_.size() * sizeof(decltype(data_)::value_type);
    for (const auto &entry : data_) {
      bytes += entry.first.size();
    }
    return bytes;
  }

 protected:
  explicit SerializableObject(std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data)
      : Serializable(ValueType::ObjectType), data_(std::move(data)) {}

  std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data_;
  std::shared_ptr<facebook::jsi::NativeState> nativeState_;
};

facebook::jsi::Value makeSerializableObject(
    facebook::jsi::Runtime &rt,
    facebook::jsi::Object object,
    bool shouldRetainRemote,
    const facebook::jsi::Value &nativeStateSource);

} // namespace worklets
