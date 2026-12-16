#pragma once

#include <jsi/jsi.h>
#include <worklets/Compat/StableApi.h>
#include <worklets/Tools/RNRuntimeStatus.h>
#include <worklets/Tools/WorkletsJSIUtils.h>
#include <worklets/WorkletRuntime/RuntimeIdentity.h>
#include <worklets/WorkletRuntime/RuntimeManager.h>

#include <concepts>
#include <memory>
#include <new>
#include <stdexcept>
#include <string>
#include <utility>

namespace worklets {

// Frees the heap-allocated facebook::jsi::Value wrapper without running ~facebook::jsi::Value.
// Use when the runtime that owns the JSI handle is already gone. When the
// owning runtime is terminated, the orphaned JSI objects would crash the app
// if their destructors ran, because they call into memory managed by the
// terminated runtime. The JS object itself lived inside the runtime's heap
// and was reclaimed with the runtime; only the C++ wrapper allocation
// remains, and we free it here without invoking ~facebook::jsi::Value.
// See https://github.com/facebook/hermes/blob/75b617a/API/jsi/jsi/jsi.h#L833
inline void freeWithoutCallingDestructor(std::unique_ptr<facebook::jsi::Value> &value) {
  ::operator delete(value.release());
}

template <std::invocable<bool> TFn>
void runWhileOwnerLocked(const RuntimeIdentity &owner, TFn &&fn) {
  if (owner.isRNRuntime()) {
    const auto rnRuntimeStatus = owner.lockRNRuntimeStatus();
    if (rnRuntimeStatus == nullptr) {
      std::forward<TFn>(fn)(false);
      return;
    }
    rnRuntimeStatus->runWhileLocked([&fn](bool isDead) { std::forward<TFn>(fn)(!isDead); });
    return;
  }

  const auto runtimeManager = owner.lockRuntimeManager();
  if (runtimeManager == nullptr) {
    std::forward<TFn>(fn)(false);
    return;
  }
  runtimeManager->runWhileRuntimeLocked(owner.getRuntimeId(), std::forward<TFn>(fn));
}

inline void cleanupRuntimeAware(const RuntimeIdentity &owner, std::unique_ptr<facebook::jsi::Value> &value) {
  if (value == nullptr) {
    return;
  }
  runWhileOwnerLocked(owner, [&value](bool isAlive) {
    if (isAlive) {
      value.reset();
    } else {
      freeWithoutCallingDestructor(value);
    }
  });
}

inline void cleanupRuntimeAware(const RuntimeIdentity &owner, facebook::jsi::Value &value) {
  if (value.isUndefined()) {
    return;
  }
  runWhileOwnerLocked(owner, [&value](bool isAlive) {
    if (isAlive) {
      value.~Value();
    }
    new (&value) facebook::jsi::Value(facebook::jsi::Value::undefined());
  });
}

class SerializableJSRef : public facebook::jsi::NativeState {
 private:
  const std::shared_ptr<Serializable> value_;

 public:
  explicit SerializableJSRef(const std::shared_ptr<Serializable> &value) : value_(value) {}

  ~SerializableJSRef() override;

  std::shared_ptr<Serializable> value() const {
    return value_;
  }

  static facebook::jsi::Object newNativeStateObject(
      facebook::jsi::Runtime &rt,
      const std::shared_ptr<Serializable> &value) {
    auto object = facebook::jsi::Object(rt);
    object.setNativeState(rt, std::make_shared<SerializableJSRef>(value));
    object.setProperty(rt, "__serializableRef", true);
    return object;
  }
};

// Non-owning serializableMappingCache entry for a clone whose subtree holds a JS function.
// Such a clone owns a SerializableRemoteFunction, which holds the function with a strong jsi::Value
// that the GC treats as a root. If the cache owned the clone, a function whose closure reaches the
// cache key would close a cycle that no GC can collect, even within one runtime:
// key -> clone -> NativeState -> remote function -> function -> key.
// The marker hands back the same Serializable while some other owner keeps it alive. Its
// destructor only drops a weak count, so it is safe on any thread, during GC and after either
// runtime is gone.
class WeakSerializableJSRef : public facebook::jsi::NativeState {
 private:
  const std::weak_ptr<Serializable> value_;

 public:
  explicit WeakSerializableJSRef(const std::shared_ptr<Serializable> &value) : value_(value) {}

  std::shared_ptr<Serializable> lock() const {
    return value_.lock();
  }
};

facebook::jsi::Function getValueUnpacker(facebook::jsi::Runtime &rt);

#ifdef WORKLETS_BOUND_HERMES
[[nodiscard]]
bool isHermesProxy(facebook::jsi::Runtime &rt, const facebook::jsi::Value &value);

[[nodiscard]]
facebook::jsi::Value makeSerializableGraph(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &value,
    const std::string &kind,
    bool shouldRetainRemote,
    const facebook::jsi::Function &delegate);
#endif

[[nodiscard]]
facebook::jsi::Value makeSerializableClone(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &value,
    const facebook::jsi::Value &shouldRetainRemote,
    const facebook::jsi::Value &nativeStateSource);

[[nodiscard]]
std::shared_ptr<Serializable> extractSerializableOrThrow(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &maybeSerializableValue,
    const std::string &errorMessage = "[Worklets] Expecting the object to be of type SerializableJSRef.");

[[nodiscard]]
std::shared_ptr<Serializable> extractSerializableOrThrow(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Object &maybeSerializableValue,
    const std::string &errorMessage = "[Worklets] Expecting the object to be of type SerializableJSRef.");

template <typename TSerializable>
[[nodiscard]]
std::shared_ptr<TSerializable> extractSerializableOrThrow(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &serializableRef,
    const std::string &errorMessage = "[Worklets] Expected a serializable.") {
  auto res = std::dynamic_pointer_cast<TSerializable>(extractSerializableOrThrow(rt, serializableRef, errorMessage));
  if (!res) {
    throw std::runtime_error(errorMessage);
  }
  return res;
}

template <typename TSerializable>
[[nodiscard]]
std::shared_ptr<TSerializable> extractSerializableOrThrow(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Object &serializableRef,
    const std::string &errorMessage = "[Worklets] Expected a serializable.") {
  auto res = std::dynamic_pointer_cast<TSerializable>(extractSerializableOrThrow(rt, serializableRef, errorMessage));
  if (!res) {
    throw std::runtime_error(errorMessage);
  }
  return res;
}

template <typename TSerializable>
concept SerializableType = std::derived_from<TSerializable, Serializable>;

} // namespace worklets

namespace worklets::jsi_utils {

template <SerializableType TSerializable>
  requires(!NativeStateType<TSerializable>)
struct ArgumentReader<std::shared_ptr<TSerializable>> {
  static std::shared_ptr<TSerializable> read(facebook::jsi::Runtime &rt, const facebook::jsi::Value &value) {
    return extractSerializableOrThrow<TSerializable>(rt, value);
  }
};

template <SerializableType TSerializable>
  requires NativeStateType<TSerializable>
struct ArgumentReader<std::shared_ptr<TSerializable>> {
  static std::shared_ptr<TSerializable> read(facebook::jsi::Runtime &rt, const facebook::jsi::Value &value) {
    return extractSerializableOrThrow<TSerializable>(rt, value);
  }
};

} // namespace worklets::jsi_utils
