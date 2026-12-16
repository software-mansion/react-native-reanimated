#pragma once

#include <jsi/jsi.h>
#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/SharedItems/SynchronizableAccess.h>

#include <memory>
#include <stdexcept>
#include <type_traits>
#include <utility>
#include <variant>

namespace worklets {

using SynchronizableValue = std::variant<std::shared_ptr<Serializable>, double, bool>;
using SynchronizableFixedValue = std::variant<double, bool>;

class Synchronizable : public SynchronizableAccess,
                       public Serializable,
                       public facebook::jsi::NativeState,
                       public std::enable_shared_from_this<Synchronizable> {
 public:
  static std::shared_ptr<Synchronizable> extractSynchronizableOrThrow(
      facebook::jsi::Runtime &rt,
      const facebook::jsi::Value &value) {
    auto serializable =
        extractSerializableOrThrow(rt, value, "[Worklets] Expecting the object to be of type SerializableJSRef.");

    auto synchronizable = std::dynamic_pointer_cast<Synchronizable>(serializable);
    react_native_assert(synchronizable != nullptr && "[Worklets] Expected the object to be a Synchronizable.");

    return synchronizable;
  }

  bool isFixed() const {
    return isFixed_;
  }

  /**
   * Can run concurrently with getDirty, setDirty, getBlocking, setBlocking.
   */
  virtual SynchronizableValue getDirty() = 0;

  /**
   * Can run concurrently with getDirty, getBlocking.
   * Can't run concurrently with setDirty, setBlocking.
   */
  virtual SynchronizableValue getBlocking() = 0;

  /**
   * Can run concurrently with getDirty, setDirty.
   * Can't run concurrently with getBlocking, setBlocking.
   */
  virtual void setDirty(const SynchronizableFixedValue &value) = 0;

  /**
   * Can run concurrently with getDirty.
   * Can't run concurrently with getBlocking, setDirty, setBlocking.
   */
  virtual void setBlocking(const std::shared_ptr<Serializable> &value) = 0;

  virtual void setBlocking(const SynchronizableFixedValue &value) = 0;

  facebook::jsi::Value toJSValue(facebook::jsi::Runtime &rt) final {
    auto synchronizableUnpacker = rt.global().getProperty(rt, "__synchronizableUnpacker");
    react_native_assert(synchronizableUnpacker.isObject() && "synchronizableUnpacker not found");
    auto ref = SerializableJSRef::newNativeStateObject(rt, this->shared_from_this());
    return synchronizableUnpacker.getObject(rt).getFunction(rt).call(
        rt, std::move(ref), facebook::jsi::Value(isFixed()));
  }

  ~Synchronizable() override = default;

 protected:
  explicit Synchronizable(bool isFixed) : Serializable(ValueType::SynchronizableType), isFixed_(isFixed) {}

 private:
  const bool isFixed_;
};

inline facebook::jsi::Value synchronizableValueToJSValue(facebook::jsi::Runtime &rt, const SynchronizableValue &value) {
  return std::visit(
      [&rt](const auto &alternative) -> facebook::jsi::Value {
        using TAlternative = std::decay_t<decltype(alternative)>;
        if constexpr (std::is_same_v<TAlternative, std::shared_ptr<Serializable>>) {
          return alternative->toJSValue(rt);
        } else {
          return facebook::jsi::Value(alternative);
        }
      },
      value);
}

inline SynchronizableFixedValue toSynchronizableFixedValue(const SynchronizableValue &value) {
  if (const auto *number = std::get_if<double>(&value)) {
    return *number;
  }
  if (const auto *boolean = std::get_if<bool>(&value)) {
    return *boolean;
  }
  throw std::runtime_error("[Worklets] Expected a number or boolean for a fixed-type Synchronizable.");
}

inline std::shared_ptr<Serializable> toSynchronizableSerializable(const SynchronizableValue &value) {
  if (const auto *serializable = std::get_if<std::shared_ptr<Serializable>>(&value)) {
    return *serializable;
  }
  throw std::runtime_error("[Worklets] Value must be a Serializable.");
}

} // namespace worklets

namespace worklets::jsi_utils {

template <>
inline SynchronizableFixedValue get<SynchronizableFixedValue>(
    facebook::jsi::Runtime &,
    const facebook::jsi::Value *value) {
  if (value->isBool()) {
    return value->getBool();
  }
#ifndef NDEBUG
  if (!value->isNumber()) {
    throw std::runtime_error("[Worklets] Expected a number or boolean for a fixed-type Synchronizable.");
  }
#endif // NDEBUG
  return value->getNumber();
}

template <>
inline SynchronizableValue get<SynchronizableValue>(facebook::jsi::Runtime &rt, const facebook::jsi::Value *value) {
  if (value->isBool()) {
    return value->getBool();
  }
  if (value->isNumber()) {
    return value->getNumber();
  }
  return extractSerializableOrThrow(rt, *value);
}

} // namespace worklets::jsi_utils
