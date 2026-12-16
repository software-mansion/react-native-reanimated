#include <jsi/jsi.h>
#ifdef WORKLETS_BOUND_HERMES
#include <jsi/SerializationDelegate.h>
#endif
#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/SharedItems/Serializable/RetainingSerializable.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/SharedItems/Serializable/SerializableArray.h>
#include <worklets/SharedItems/Serializable/SerializableArrayBuffer.h>
#include <worklets/SharedItems/Serializable/SerializableBigInt.h>
#include <worklets/SharedItems/Serializable/SerializableHostFunction.h>
#include <worklets/SharedItems/Serializable/SerializableHostObject.h>
#include <worklets/SharedItems/Serializable/SerializableMap.h>
#include <worklets/SharedItems/Serializable/SerializableObject.h>
#include <worklets/SharedItems/Serializable/SerializableRegExp.h>
#include <worklets/SharedItems/Serializable/SerializableScalar.h>
#include <worklets/SharedItems/Serializable/SerializableSet.h>
#include <worklets/SharedItems/Serializable/SerializableString.h>
#include <worklets/SharedItems/Serializable/SerializableWorklet.h>

#include <memory>
#include <new>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

using namespace facebook;

namespace worklets {

jsi::Function getValueUnpacker(jsi::Runtime &rt) {
  auto valueUnpacker = rt.global().getProperty(rt, "__valueUnpacker");
  react_native_assert(valueUnpacker.isObject() && "valueUnpacker not found");
  return valueUnpacker.asObject(rt).asFunction(rt);
}

#ifdef WORKLETS_BOUND_HERMES

static jsi::IDelegatedSerialization &serialization(jsi::Runtime &rt) {
  auto *api = jsi::castInterface<jsi::IDelegatedSerialization>(&rt);
  if (!api) {
    throw std::runtime_error("[Worklets] Bound serialization requires the custom Hermes runtime.");
  }
  return *api;
}

bool isHermesProxy(jsi::Runtime &rt, const jsi::Value &value) {
  return serialization(rt).isProxy(value);
}

template <typename Container>
class SerializableGraph : public Container {
 public:
  SerializableGraph(jsi::Runtime &rt, const jsi::Value &value, const jsi::Function &delegate)
      : graph_(serialization(rt).serializeWithDelegate(value, [&](uint32_t id, const jsi::Value &item) {
          if (id == 0) {
            return false;
          }
          auto ref = delegate.call(rt, item, isHermesProxy(rt, item));
          if (ref.isUndefined()) {
            return false;
          }
          external_.emplace(id, extractSerializableOrThrow(rt, ref));
          return true;
        })) {}

  jsi::Value toJSValue(jsi::Runtime &rt) override {
    return serialization(rt).deserializeWithDelegate(
        graph_, [&](uint32_t id) { return std::as_const(external_).at(id)->toJSValue(rt); });
  }

 private:
  std::unordered_map<uint32_t, std::shared_ptr<Serializable>> external_;
  const std::shared_ptr<jsi::Serialized> graph_;
};

class SerializableArrayGraph : public SerializableGraph<SerializableArray> {
 public:
  using SerializableGraph::SerializableGraph;

  std::vector<jsi::Value> getJSIValueArr(jsi::Runtime &rt) override {
    const auto array = toJSValue(rt).asObject(rt).asArray(rt);
    const auto size = array.size(rt);
    std::vector<jsi::Value> args;
    args.reserve(size);
    for (size_t i = 0; i < size; ++i) {
      args.push_back(array.getValueAtIndex(rt, i));
    }
    return args;
  }
};

jsi::Value makeSerializableGraph(
    jsi::Runtime &rt,
    const jsi::Value &value,
    const std::string &kind,
    bool shouldRetainRemote,
    const jsi::Function &delegate) {
  auto make = [&]<typename Graph>() {
    std::shared_ptr<Serializable> clone;
    if (shouldRetainRemote) {
      clone = std::make_shared<RetainingSerializable<Graph>>(rt, value, delegate);
    } else {
      clone = std::make_shared<Graph>(rt, value, delegate);
    }
    return SerializableJSRef::newNativeStateObject(rt, clone);
  };
  if (kind == "array") {
    return make.operator()<SerializableArrayGraph>();
  }
  if (kind == "object") {
    return make.operator()<SerializableGraph<SerializableObject>>();
  }
  if (kind == "map") {
    return make.operator()<SerializableGraph<SerializableMap>>();
  }
  if (kind == "set") {
    return make.operator()<SerializableGraph<SerializableSet>>();
  }
  if (kind == "buffer") {
    return make.operator()<SerializableGraph<SerializableArrayBuffer>>();
  }
  if (kind == "regexp") {
    return make.operator()<SerializableGraph<SerializableRegExp>>();
  }
  throw std::runtime_error("[Worklets] Unknown serializable graph kind.");
}

#endif

jsi::Value makeSerializableClone(
    jsi::Runtime &rt,
    const jsi::Value &value,
    const jsi::Value &shouldRetainRemote,
    const jsi::Value &nativeStateSource) {
  std::shared_ptr<Serializable> serializable;
  if (value.isObject()) {
    auto object = value.asObject(rt);
    const auto &source = nativeStateSource.isObject() ? nativeStateSource : value;
    if (source.asObject(rt).isFunction(rt)) {
      const auto workletHash = object.getProperty(rt, "__workletHash");
      if (!workletHash.isUndefined() &&
          extractSerializableOrThrow(rt, workletHash)->valueType() != Serializable::ValueType::UndefinedType) {
        return makeSerializableWorklet(rt, object, false);
      }
    }
    if (object.isFunction(rt)) {
      auto fun = object.asFunction(rt);
      if (fun.isHostFunction(rt)) {
        auto name = fun.getProperty(rt, "name").asString(rt).utf8(rt);
        return makeSerializableHostFunction(
            rt, fun.getHostFunction(rt), name, fun.getProperty(rt, "length").asNumber());
      } else {
        throw std::runtime_error(
            "[Worklets] Cloning remote functions from Worklet Runtimes is only available in Bundle Mode.");
      }
    } else if (object.isArray(rt)) {
      if (shouldRetainRemote.isBool() && shouldRetainRemote.getBool()) {
        serializable = std::make_shared<RetainingSerializable<SerializableArray>>(rt, object.asArray(rt));
      } else {
        serializable = std::make_shared<SerializableArray>(rt, object.asArray(rt));
      }
    } else if (object.isArrayBuffer(rt)) {
      serializable = std::make_shared<SerializableArrayBuffer>(rt, object.getArrayBuffer(rt));
    } else if (object.isHostObject(rt)) {
      if (object.isHostObject<SerializableJSRef>(rt)) {
        return object;
      }
      serializable = std::make_shared<SerializableHostObject>(rt, object.getHostObject(rt));
    } else {
      if (shouldRetainRemote.isBool() && shouldRetainRemote.getBool()) {
        serializable = std::make_shared<RetainingSerializable<SerializableObject>>(rt, object, nativeStateSource);
      } else {
        serializable = std::make_shared<SerializableObject>(rt, object, nativeStateSource);
      }
    }
  } else if (value.isString()) {
    serializable = std::make_shared<SerializableString>(value.asString(rt).utf8(rt));
  } else if (value.isUndefined()) {
    serializable = std::make_shared<SerializableScalar>();
  } else if (value.isNull()) {
    serializable = std::make_shared<SerializableScalar>(nullptr);
  } else if (value.isBool()) {
    serializable = std::make_shared<SerializableScalar>(value.getBool());
  } else if (value.isNumber()) {
    serializable = std::make_shared<SerializableScalar>(value.getNumber());
  } else if (value.isBigInt()) {
    serializable = std::make_shared<SerializableBigInt>(rt, value.getBigInt(rt));
  } else if (value.isSymbol()) {
    // TODO: this is only a placeholder implementation, here we replace symbols
    // with strings in order to make certain objects to be captured. There isn't
    // yet any use-case for using symbols on the UI runtime so it is fine to keep
    // it like this for now.
    serializable = std::make_shared<SerializableString>(value.getSymbol(rt).toString(rt));
  } else {
    throw std::runtime_error("[Worklets] Attempted to convert an unsupported value type.");
  }
  return SerializableJSRef::newNativeStateObject(rt, serializable);
}

std::shared_ptr<Serializable> extractSerializableOrThrow(
    jsi::Runtime &rt,
    const jsi::Value &maybeSerializableValue,
    const std::string &errorMessage) {
  if (maybeSerializableValue.isObject()) {
    auto object = maybeSerializableValue.getObject(rt);
    return extractSerializableOrThrow(rt, object, errorMessage);
  } else if (maybeSerializableValue.isUndefined()) {
    return Serializable::undefined();
  }
  throw std::runtime_error(errorMessage);
}

std::shared_ptr<Serializable> extractSerializableOrThrow(
    jsi::Runtime &rt,
    const jsi::Object &maybeSerializableValue,
    const std::string &errorMessage) {
  if (maybeSerializableValue.hasNativeState(rt)) {
    auto nativeState = maybeSerializableValue.getNativeState(rt);
    // Other native state, such as a `WeakSerializableJSRef` marker, is not a serializable.
    auto serializableRef = std::dynamic_pointer_cast<SerializableJSRef>(nativeState);
    if (serializableRef) {
      return serializableRef->value();
    }
  }
  throw std::runtime_error(errorMessage);
}

Serializable::~Serializable() = default;

std::shared_ptr<Serializable> Serializable::undefined() {
  static auto undefined = std::make_shared<SerializableScalar>();
  return undefined;
}

SerializableJSRef::~SerializableJSRef() = default;

} // namespace worklets
