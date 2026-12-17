#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/NativeSerializer.h>
#include <worklets/SharedItems/Serializable/RetainingSerializable.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/SharedItems/Serializable/SerializableArray.h>
#include <worklets/SharedItems/Serializable/SerializableArrayBuffer.h>
#include <worklets/SharedItems/Serializable/SerializableBigInt.h>
#include <worklets/SharedItems/Serializable/SerializableError.h>
#include <worklets/SharedItems/Serializable/SerializableHostFunction.h>
#include <worklets/SharedItems/Serializable/SerializableHostObject.h>
#include <worklets/SharedItems/Serializable/SerializableImport.h>
#include <worklets/SharedItems/Serializable/SerializableMap.h>
#include <worklets/SharedItems/Serializable/SerializableObject.h>
#include <worklets/SharedItems/Serializable/SerializableRegExp.h>
#include <worklets/SharedItems/Serializable/SerializableRemoteFunction.h>
#include <worklets/SharedItems/Serializable/SerializableScalar.h>
#include <worklets/SharedItems/Serializable/SerializableSet.h>
#include <worklets/SharedItems/Serializable/SerializableString.h>
#include <worklets/SharedItems/Serializable/SerializableWorklet.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

using namespace facebook;

namespace worklets {

namespace {

constexpr int kCycleDepthThreshold = 30;
constexpr int kMaxSerializationDepth = 512;

bool isValidArrayViewName(std::string_view name) {
  static constexpr std::array<std::string_view, 12> kValidNames = {
      "Int8Array",
      "Uint8Array",
      "Uint8ClampedArray",
      "Int16Array",
      "Uint16Array",
      "Int32Array",
      "Uint32Array",
      "Float32Array",
      "Float64Array",
      "BigInt64Array",
      "BigUint64Array",
      "DataView",
  };
  return std::find(kValidNames.begin(), kValidNames.end(), name) != kValidNames.end();
}

bool isTruthy(const jsi::Value &val) {
  if (val.isUndefined() || val.isNull()) {
    return false;
  }
  if (val.isBool()) {
    return val.getBool();
  }
  if (val.isNumber()) {
    const double d = val.getNumber();
    return d != 0.0 && d == d;
  }
  return true;
}

struct DeepAncestorGuard {
  std::vector<jsi::Value> *ancestors{nullptr};

  ~DeepAncestorGuard() {
    if (ancestors != nullptr) {
      ancestors->pop_back();
    }
  }
};

class NativeSerializer {
 public:
  NativeSerializer(
      jsi::Runtime &rt,
      const jsi::Value &mappingEntries,
      const jsi::Value &remoteFunctionBearingFlag,
      const jsi::Value &fallbackSerializer,
      bool isDev,
      bool isBundleModeEnabled,
      const RuntimeIdentity &hostIdentity,
      const std::shared_ptr<JSScheduler> &jsScheduler)
      : rt_(rt),
        remoteFunctionBearingFlag_(remoteFunctionBearingFlag),
        fallbackSerializer_(fallbackSerializer),
        isDev_(isDev),
        isBundleModeEnabled_(isBundleModeEnabled),
        hostIdentity_(hostIdentity),
        jsScheduler_(jsScheduler),
        hasMappingEntries_(mappingEntries.isObject()),
        hasFallback_(fallbackSerializer.isObject()) {
    if (hasMappingEntries_) {
      mappingEntriesObj_ = mappingEntries.getObject(rt_);
    }
  }

  [[nodiscard]] bool holdsRemoteFunction() const noexcept {
    return holdsRemoteFunction_;
  }

  jsi::Value serializeTopLevel(const jsi::Value &val, bool shouldPersistRemote) {
    if (val.isObject()) {
      auto obj = val.getObject(rt_);
      if (obj.hasNativeState<SerializableJSRef>(rt_)) {
        auto serializable = obj.getNativeState<SerializableJSRef>(rt_)->value();
        if (serializable->valueType() == Serializable::ValueType::RemoteFunctionType) {
          holdsRemoteFunction_ = true;
        }
        return jsi::Value(rt_, obj);
      }
    }

    auto serializable = serializeValue(val, shouldPersistRemote, 0);
    if (directReturn_.has_value()) {
      return std::move(*directReturn_);
    }
    return SerializableJSRef::newNativeStateObject(rt_, serializable);
  }

 private:
  jsi::Function &getWeakMapGet() {
    if (!weakMapGet_.has_value()) {
      weakMapGet_ = mappingEntriesObj_->getPropertyAsFunction(rt_, "get");
    }
    return *weakMapGet_;
  }

  jsi::Function &getWeakMapSet() {
    if (!weakMapSet_.has_value()) {
      weakMapSet_ = mappingEntriesObj_->getPropertyAsFunction(rt_, "set");
    }
    return *weakMapSet_;
  }

  void ensureObjectBuiltins() {
    if (!objectGetPrototypeOf_.has_value()) {
      auto objectCtor = rt_.global().getPropertyAsObject(rt_, "Object");
      objectGetPrototypeOf_ = objectCtor.getPropertyAsFunction(rt_, "getPrototypeOf");
      objectPrototype_ = objectCtor.getProperty(rt_, "prototype");
    }
  }

  jsi::Value getPrototypeOf(const jsi::Value &val) {
    ensureObjectBuiltins();
    return objectGetPrototypeOf_->call(rt_, val);
  }

  bool isPlainJSObject(const jsi::Value &proto) {
    ensureObjectBuiltins();
    return jsi::Value::strictEquals(rt_, proto, *objectPrototype_);
  }

  jsi::Function &getSetCtor() {
    if (!setCtor_.has_value()) {
      setCtor_ = rt_.global().getPropertyAsFunction(rt_, "Set");
    }
    return *setCtor_;
  }

  jsi::Function &getMapCtor() {
    if (!mapCtor_.has_value()) {
      mapCtor_ = rt_.global().getPropertyAsFunction(rt_, "Map");
    }
    return *mapCtor_;
  }

  jsi::Function &getRegExpCtor() {
    if (!regExpCtor_.has_value()) {
      regExpCtor_ = rt_.global().getPropertyAsFunction(rt_, "RegExp");
    }
    return *regExpCtor_;
  }

  jsi::Function &getErrorCtor() {
    if (!errorCtor_.has_value()) {
      errorCtor_ = rt_.global().getPropertyAsFunction(rt_, "Error");
    }
    return *errorCtor_;
  }

  bool isArrayBufferView(const jsi::Value &val) {
    if (!arrayBufferIsView_.has_value()) {
      arrayBufferCtor_ = rt_.global().getPropertyAsObject(rt_, "ArrayBuffer");
      arrayBufferIsView_ = arrayBufferCtor_->getPropertyAsFunction(rt_, "isView");
    }
    auto res = arrayBufferIsView_->callWithThis(rt_, *arrayBufferCtor_, val);
    return res.isBool() && res.getBool();
  }

  std::shared_ptr<Serializable> serializeViaFallback(const jsi::Value &val, bool shouldPersistRemote, int depth) {
    if (!hasFallback_) {
      return Serializable::undefined();
    }
    if (!fallbackFn_.has_value()) {
      fallbackFn_ = fallbackSerializer_.getObject(rt_).asFunction(rt_);
    }
    auto res = fallbackFn_->call(rt_, val, jsi::Value(shouldPersistRemote), jsi::Value(depth));
    if (depth == 0) {
      directReturn_ = std::move(res);
      return nullptr;
    }
    return extractSerializableOrThrow(rt_, res);
  }

  std::shared_ptr<Serializable>
  tryLookupCache(const jsi::Object &obj, const jsi::Value &val, bool shouldPersistRemote, int depth) {
    if (hasMappingEntries_) {
      auto cached = getWeakMapGet().callWithThis(rt_, *mappingEntriesObj_, val);
      if (!cached.isUndefined()) {
        if (cached.isSymbol()) {
          if (jsi::Value::strictEquals(rt_, cached, remoteFunctionBearingFlag_)) {
            holdsRemoteFunction_ = true;
          }
          if (obj.hasNativeState<SerializableJSRef>(rt_)) {
            return obj.getNativeState<SerializableJSRef>(rt_)->value();
          }
        } else if (cached.isObject()) {
          auto cachedObj = cached.getObject(rt_);
          if (cachedObj.hasNativeState<SerializableJSRef>(rt_)) {
            return cachedObj.getNativeState<SerializableJSRef>(rt_)->value();
          }
          // RemoteFunctionBearingEntry or other non-SerializableRef entry: delegate to JS
          return serializeViaFallback(val, shouldPersistRemote, depth);
        }
      }
    }

    if (obj.hasNativeState<SerializableJSRef>(rt_)) {
      auto serializable = obj.getNativeState<SerializableJSRef>(rt_)->value();
      if (serializable->valueType() == Serializable::ValueType::RemoteFunctionType) {
        holdsRemoteFunction_ = true;
      }
      return serializable;
    }

    return nullptr;
  }

  static bool isCacheableValueType(Serializable::ValueType type) noexcept {
    switch (type) {
      case Serializable::ValueType::ObjectType:
      case Serializable::ValueType::ArrayType:
      case Serializable::ValueType::WorkletType:
      case Serializable::ValueType::ArrayBufferType:
      case Serializable::ValueType::HostObjectType:
      case Serializable::ValueType::MapType:
      case Serializable::ValueType::SetType:
      case Serializable::ValueType::RegExpType:
      case Serializable::ValueType::ErrorType:
        return true;
      default:
        return false;
    }
  }

  void cacheIfPure(
      const jsi::Value &val,
      const std::shared_ptr<Serializable> &serialized,
      bool prevHoldsRemoteFunction) {
    if (hasMappingEntries_ && serialized != nullptr && holdsRemoteFunction_ == prevHoldsRemoteFunction &&
        isCacheableValueType(serialized->valueType())) {
      auto ref = SerializableJSRef::newNativeStateObject(rt_, serialized);
      getWeakMapSet().callWithThis(rt_, *mappingEntriesObj_, val, std::move(ref));
    }
  }

  std::shared_ptr<Serializable>
  serializeValue(const jsi::Value &val, bool shouldPersistRemote, int depth, bool skipCacheLookup = false) {
    // Primitives: zero JS calls, pure C++
    if (val.isNumber()) {
      return std::make_shared<SerializableScalar>(val.getNumber());
    }
    if (val.isString()) {
      return std::make_shared<SerializableString>(val.getString(rt_).utf8(rt_));
    }
    if (val.isBool()) {
      return std::make_shared<SerializableScalar>(val.getBool());
    }
    if (val.isUndefined()) {
      return Serializable::undefined();
    }
    if (val.isNull()) {
      return std::make_shared<SerializableScalar>(nullptr);
    }
    if (val.isBigInt()) {
      return std::make_shared<SerializableBigInt>(rt_, val.getBigInt(rt_));
    }
    if (val.isSymbol()) {
      return std::make_shared<SerializableString>(val.getSymbol(rt_).toString(rt_));
    }

    // Object / Function
    if (depth >= kMaxSerializationDepth) {
      throw jsi::JSError(
          rt_, "[Worklets] Trying to convert a cyclic object to a serializable. This is not supported.");
    }

    DeepAncestorGuard cycleGuard;
    if (depth >= kCycleDepthThreshold) {
      for (const auto &ancestor : deepAncestors_) {
        if (jsi::Value::strictEquals(rt_, ancestor, val)) {
          throw jsi::JSError(
              rt_, "[Worklets] Trying to convert a cyclic object to a serializable. This is not supported.");
        }
      }
      deepAncestors_.emplace_back(rt_, val);
      cycleGuard.ancestors = &deepAncestors_;
    }

    auto obj = val.getObject(rt_);

    // For nested objects (depth > 0), check serializableMappingEntries and NativeState<SerializableJSRef>
    if (depth > 0 && !skipCacheLookup) {
      if (auto cached = tryLookupCache(obj, val, shouldPersistRemote, depth)) {
        return cached;
      }
    }

    // 1. Array
    if (obj.isArray(rt_)) {
      auto arr = obj.getArray(rt_);
      const size_t len = arr.size(rt_);
      std::vector<std::shared_ptr<Serializable>> elements;
      elements.reserve(len);
      const bool cacheTopLevelElements = (depth == 0 && hasMappingEntries_ && len <= 8);
      for (size_t i = 0; i < len; ++i) {
        auto elemVal = arr.getValueAtIndex(rt_, i);
        if (cacheTopLevelElements && elemVal.isObject()) {
          auto elemObj = elemVal.getObject(rt_);
          if (auto cached = tryLookupCache(elemObj, elemVal, shouldPersistRemote, depth + 1)) {
            elements.push_back(std::move(cached));
            continue;
          }
          const bool prevHolds = holdsRemoteFunction_;
          auto serialized = serializeValue(elemVal, shouldPersistRemote, depth + 1, /*skipCacheLookup=*/true);
          cacheIfPure(elemVal, serialized, prevHolds);
          elements.push_back(std::move(serialized));
          continue;
        }
        elements.push_back(serializeValue(elemVal, shouldPersistRemote, depth + 1));
      }
      if (shouldPersistRemote) {
        return std::make_shared<RetainingSerializable<SerializableArray>>(rt_, std::move(elements));
      }
      return std::make_shared<SerializableArray>(std::move(elements));
    }

    // 2. Function (Import, RemoteFunction, Worklet, HostFunction, JS function)
    if (obj.isFunction(rt_)) {
      return serializeFunction(obj, val, shouldPersistRemote, depth);
    }

    // 3. HostObject
    if (obj.isHostObject(rt_)) {
      return std::make_shared<SerializableHostObject>(rt_, obj.getHostObject(rt_));
    }

    // 4. ArrayBuffer
    if (obj.isArrayBuffer(rt_)) {
      return std::make_shared<SerializableArrayBuffer>(rt_, obj.getArrayBuffer(rt_));
    }

    // 5. Prototype-based dispatch
    auto proto = getPrototypeOf(val);

    // 5a. Plain JS Object (most common case)
    if (isPlainJSObject(proto)) {
      return serializePlainObject(obj, shouldPersistRemote, depth);
    }

    // 5b. TurboModuleLike (prototype is a HostObject): delegate to JS fallback
    if (proto.isObject() && proto.getObject(rt_).isHostObject(rt_)) {
      return serializeViaFallback(val, shouldPersistRemote, depth);
    }

    // 5c. Set
    if (obj.instanceOf(rt_, getSetCtor())) {
      return serializeSet(obj, depth);
    }

    // 5d. Map
    if (obj.instanceOf(rt_, getMapCtor())) {
      return serializeMap(obj, depth);
    }

    // 5e. RegExp
    if (obj.instanceOf(rt_, getRegExpCtor())) {
      auto source = obj.getProperty(rt_, "source").asString(rt_).utf8(rt_);
      auto flags = obj.getProperty(rt_, "flags").asString(rt_).utf8(rt_);
      return std::make_shared<SerializableRegExp>(source, flags);
    }

    // 5f. Error
    if (obj.instanceOf(rt_, getErrorCtor())) {
      auto nameVal = obj.getProperty(rt_, "name");
      auto msgVal = obj.getProperty(rt_, "message");
      auto stackVal = obj.getProperty(rt_, "stack");
      std::string name = nameVal.isString() ? nameVal.getString(rt_).utf8(rt_) : "Error";
      std::string message = msgVal.isString() ? msgVal.getString(rt_).utf8(rt_) : "";
      std::optional<std::string> stack;
      if (stackVal.isString()) {
        stack = stackVal.getString(rt_).utf8(rt_);
      }
      return std::make_shared<SerializableError>(name, message, stack);
    }

    // 5g. ArrayBufferView (TypedArrays & DataView)
    if (isArrayBufferView(val)) {
      return serializeArrayBufferView(obj);
    }

    // 5h. Custom serializables / unsupported types: delegate to JS fallback
    return serializeViaFallback(val, shouldPersistRemote, depth);
  }

  std::shared_ptr<Serializable> serializePlainObject(const jsi::Object &obj, bool shouldPersistRemote, int depth) {
    auto propNames = obj.getPropertyNames(rt_);
    const size_t size = propNames.size(rt_);
    std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data;
    data.reserve(size);
    for (size_t i = 0; i < size; ++i) {
      auto key = propNames.getValueAtIndex(rt_, i).asString(rt_);
      auto propVal = obj.getProperty(rt_, key);
      data.emplace_back(key.utf8(rt_), serializeValue(propVal, shouldPersistRemote, depth + 1));
    }
    std::shared_ptr<jsi::NativeState> nativeState;
    if (obj.hasNativeState(rt_)) {
      nativeState = obj.getNativeState(rt_);
    }
    if (shouldPersistRemote) {
      return std::make_shared<RetainingSerializable<SerializableObject>>(rt_, std::move(data), std::move(nativeState));
    }
    return std::make_shared<SerializableObject>(std::move(data), std::move(nativeState));
  }

  std::shared_ptr<Serializable>
  serializeFunction(const jsi::Object &obj, const jsi::Value &val, bool shouldPersistRemote, int depth) {
    if (isBundleModeEnabled_) {
      auto bundleData = obj.getProperty(rt_, "__bundleData");
      if (bundleData.isObject()) {
        auto bd = bundleData.getObject(rt_);
        const double source = bd.getProperty(rt_, "source").asNumber();
        auto imported = bd.getProperty(rt_, "imported").asString(rt_);
        return std::make_shared<SerializableImport>(rt_, source, imported);
      }
    }

    auto workletHash = obj.getProperty(rt_, "__workletHash");
    if (isTruthy(workletHash)) {
      return serializeWorklet(obj, val, workletHash, shouldPersistRemote, depth);
    }

    auto fun = obj.getFunction(rt_);
    std::string name;
    if (isDev_) {
      auto nameVal = fun.getProperty(rt_, "name");
      if (nameVal.isString()) {
        name = nameVal.getString(rt_).utf8(rt_);
      }
    }

    if (fun.isHostFunction(rt_)) {
      holdsRemoteFunction_ = true;
      auto lenVal = fun.getProperty(rt_, "length");
      const auto paramCount = lenVal.isNumber() ? static_cast<unsigned int>(lenVal.getNumber()) : 0u;
      return std::make_shared<SerializableHostFunction>(fun.getHostFunction(rt_), name, paramCount);
    }

    if (!isBundleModeEnabled_ && !hostIdentity_.isRNRuntime()) {
      throw std::runtime_error(
          "[Worklets] Cloning remote functions from Worklet Runtimes is only available in Bundle Mode.");
    }

    holdsRemoteFunction_ = true;
    return std::make_shared<SerializableRemoteFunction>(
        name, std::move(fun), hostIdentity_, hostIdentity_.isRNRuntime() ? jsScheduler_ : nullptr);
  }

  std::shared_ptr<Serializable> serializeWorklet(
      const jsi::Object &obj,
      const jsi::Value &val,
      const jsi::Value &workletHash,
      bool shouldPersistRemote,
      int depth) {
    // In DEV mode, nested worklets may need __pluginVersion check and registerWorkletStackDetails
    if (isDev_ && depth > 0 && hasFallback_) {
      if (!obj.getProperty(rt_, "__stackDetails").isUndefined() ||
          !obj.getProperty(rt_, "__pluginVersion").isUndefined()) {
        return serializeViaFallback(val, shouldPersistRemote, depth);
      }
    }

    const bool prevHolds = holdsRemoteFunction_;
    std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data;
    data.reserve(3);
    data.emplace_back("__workletHash", serializeValue(workletHash, shouldPersistRemote, depth + 1));

    auto closureVal = obj.getProperty(rt_, "__closure");
    if (!closureVal.isUndefined()) {
      data.emplace_back("__closure", serializeClosure(closureVal, shouldPersistRemote, depth + 1));
    }

    auto initDataVal = obj.getProperty(rt_, "__initData");
    if (!initDataVal.isUndefined()) {
      data.emplace_back("__initData", serializeInitData(initDataVal, depth + 1));
    }

    std::shared_ptr<Serializable> result;
    if (hostIdentity_.isRNRuntime() || isBundleModeEnabled_) {
      result = std::make_shared<RetainingSerializable<SerializableWorklet>>(rt_, std::move(data));
    } else {
      result = std::make_shared<SerializableWorklet>(rt_, std::move(data));
    }
    if (depth > 0) {
      cacheIfPure(val, result, prevHolds);
    }
    return result;
  }

  std::shared_ptr<Serializable> serializeClosure(const jsi::Value &closureVal, bool shouldPersistRemote, int depth) {
    if (!closureVal.isObject()) {
      return serializeValue(closureVal, shouldPersistRemote, depth);
    }
    auto closureObj = closureVal.getObject(rt_);
    if (auto cached = tryLookupCache(closureObj, closureVal, shouldPersistRemote, depth)) {
      return cached;
    }
    if (closureObj.isArray(rt_)) {
      const bool prevClosureHolds = holdsRemoteFunction_;
      auto arr = closureObj.getArray(rt_);
      const size_t len = arr.size(rt_);
      std::vector<std::shared_ptr<Serializable>> elements;
      elements.reserve(len);
      for (size_t i = 0; i < len; ++i) {
        auto elemVal = arr.getValueAtIndex(rt_, i);
        if (hasMappingEntries_ && elemVal.isObject()) {
          auto elemObj = elemVal.getObject(rt_);
          if (auto cached = tryLookupCache(elemObj, elemVal, shouldPersistRemote, depth + 1)) {
            elements.push_back(std::move(cached));
            continue;
          }
          const bool prevHolds = holdsRemoteFunction_;
          auto serialized = serializeValue(elemVal, shouldPersistRemote, depth + 1, /*skipCacheLookup=*/true);
          cacheIfPure(elemVal, serialized, prevHolds);
          elements.push_back(std::move(serialized));
          continue;
        }
        elements.push_back(serializeValue(elemVal, shouldPersistRemote, depth + 1));
      }
      std::shared_ptr<Serializable> result;
      if (shouldPersistRemote) {
        result = std::make_shared<RetainingSerializable<SerializableArray>>(rt_, std::move(elements));
      } else {
        result = std::make_shared<SerializableArray>(std::move(elements));
      }
      cacheIfPure(closureVal, result, prevClosureHolds);
      return result;
    }

    auto proto = getPrototypeOf(closureVal);
    if (!isPlainJSObject(proto)) {
      return serializeValue(closureVal, shouldPersistRemote, depth, /*skipCacheLookup=*/true);
    }

    const bool prevClosureHolds = holdsRemoteFunction_;
    auto propNames = closureObj.getPropertyNames(rt_);
    const size_t size = propNames.size(rt_);
    std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data;
    data.reserve(size);

    for (size_t i = 0; i < size; ++i) {
      auto key = propNames.getValueAtIndex(rt_, i).asString(rt_);
      auto keyUtf8 = key.utf8(rt_);
      auto propVal = closureObj.getProperty(rt_, key);
      if (hasMappingEntries_ && propVal.isObject()) {
        auto propObj = propVal.getObject(rt_);
        if (auto cached = tryLookupCache(propObj, propVal, shouldPersistRemote, depth + 1)) {
          data.emplace_back(std::move(keyUtf8), std::move(cached));
          continue;
        }
        const bool prevHolds = holdsRemoteFunction_;
        auto serialized = serializeValue(propVal, shouldPersistRemote, depth + 1, /*skipCacheLookup=*/true);
        cacheIfPure(propVal, serialized, prevHolds);
        data.emplace_back(std::move(keyUtf8), std::move(serialized));
        continue;
      }
      data.emplace_back(std::move(keyUtf8), serializeValue(propVal, shouldPersistRemote, depth + 1));
    }

    std::shared_ptr<jsi::NativeState> nativeState;
    if (closureObj.hasNativeState(rt_)) {
      nativeState = closureObj.getNativeState(rt_);
    }

    std::shared_ptr<Serializable> result;
    if (shouldPersistRemote) {
      result = std::make_shared<RetainingSerializable<SerializableObject>>(rt_, std::move(data), std::move(nativeState));
    } else {
      result = std::make_shared<SerializableObject>(std::move(data), std::move(nativeState));
    }
    cacheIfPure(closureVal, result, prevClosureHolds);
    return result;
  }

  std::shared_ptr<Serializable> serializeInitData(const jsi::Value &initDataVal, int depth) {
    if (!initDataVal.isObject()) {
      return serializeValue(initDataVal, true, depth);
    }
    auto initDataObj = initDataVal.getObject(rt_);
    if (auto cached = tryLookupCache(initDataObj, initDataVal, true, depth)) {
      return cached;
    }
    const bool prevHolds = holdsRemoteFunction_;
    auto serialized = serializeValue(initDataVal, true, depth, /*skipCacheLookup=*/true);
    // Cache __initData so subsequent closures of the same worklet reuse it
    cacheIfPure(initDataVal, serialized, prevHolds);
    return serialized;
  }

  std::shared_ptr<Serializable> serializeSet(const jsi::Object &obj, int depth) {
    std::vector<std::shared_ptr<Serializable>> elements;
    auto sizeVal = obj.getProperty(rt_, "size");
    if (sizeVal.isNumber()) {
      elements.reserve(static_cast<size_t>(sizeVal.getNumber()));
    }
    auto forEach = obj.getPropertyAsFunction(rt_, "forEach");
    auto callback = jsi::Function::createFromHostFunction(
        rt_,
        jsi::PropNameID::forAscii(rt_, "forEach"),
        1,
        [this, &elements, depth](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
          const jsi::Value undef = jsi::Value::undefined();
          elements.push_back(serializeValue(count > 0 ? args[0] : undef, false, depth + 1));
          return jsi::Value::undefined();
        });
    forEach.callWithThis(rt_, obj, std::move(callback));
    return std::make_shared<SerializableSet>(std::move(elements));
  }

  std::shared_ptr<Serializable> serializeMap(const jsi::Object &obj, int depth) {
    std::vector<std::pair<std::shared_ptr<Serializable>, std::shared_ptr<Serializable>>> entries;
    auto sizeVal = obj.getProperty(rt_, "size");
    if (sizeVal.isNumber()) {
      entries.reserve(static_cast<size_t>(sizeVal.getNumber()));
    }
    auto forEach = obj.getPropertyAsFunction(rt_, "forEach");
    auto callback = jsi::Function::createFromHostFunction(
        rt_,
        jsi::PropNameID::forAscii(rt_, "forEach"),
        2,
        [this, &entries, depth](jsi::Runtime &, const jsi::Value &, const jsi::Value *args, size_t count) {
          // Map.prototype.forEach invokes callback(value, key, map)
          const jsi::Value undef = jsi::Value::undefined();
          auto key = serializeValue(count > 1 ? args[1] : undef, false, depth + 1);
          auto val = serializeValue(count > 0 ? args[0] : undef, false, depth + 1);
          entries.emplace_back(std::move(key), std::move(val));
          return jsi::Value::undefined();
        });
    forEach.callWithThis(rt_, obj, std::move(callback));
    return std::make_shared<SerializableMap>(std::move(entries));
  }

  std::shared_ptr<Serializable> serializeArrayBufferView(const jsi::Object &obj) {
    auto ctor = obj.getPropertyAsObject(rt_, "constructor");
    auto typeName = ctor.getProperty(rt_, "name").asString(rt_).utf8(rt_);
    if (!isValidArrayViewName(typeName)) {
      throw jsi::JSError(rt_, "[Worklets] Invalid array view name `" + typeName + "`.");
    }
    auto buffer = obj.getPropertyAsObject(rt_, "buffer").getArrayBuffer(rt_);
    const auto byteOffset = static_cast<size_t>(obj.getProperty(rt_, "byteOffset").asNumber());
    const auto length = typeName == "DataView"
        ? static_cast<size_t>(obj.getProperty(rt_, "byteLength").asNumber())
        : static_cast<size_t>(obj.getProperty(rt_, "length").asNumber());
    return std::make_shared<SerializableArrayBuffer>(rt_, buffer, ArrayBufferMetadata{typeName, byteOffset, length});
  }

  jsi::Runtime &rt_;
  const jsi::Value &remoteFunctionBearingFlag_;
  const jsi::Value &fallbackSerializer_;
  bool isDev_;
  bool isBundleModeEnabled_;
  const RuntimeIdentity &hostIdentity_;
  const std::shared_ptr<JSScheduler> &jsScheduler_;
  bool hasMappingEntries_;
  bool hasFallback_;
  bool holdsRemoteFunction_{false};
  std::optional<jsi::Value> directReturn_;

  std::optional<jsi::Object> mappingEntriesObj_;
  std::optional<jsi::Function> weakMapGet_;
  std::optional<jsi::Function> weakMapSet_;
  std::optional<jsi::Function> objectGetPrototypeOf_;
  std::optional<jsi::Value> objectPrototype_;
  std::optional<jsi::Function> setCtor_;
  std::optional<jsi::Function> mapCtor_;
  std::optional<jsi::Function> regExpCtor_;
  std::optional<jsi::Function> errorCtor_;
  std::optional<jsi::Object> arrayBufferCtor_;
  std::optional<jsi::Function> arrayBufferIsView_;
  std::optional<jsi::Function> fallbackFn_;

  std::vector<jsi::Value> deepAncestors_;
};

} // namespace

jsi::Value makeSerializableNative(
    jsi::Runtime &rt,
    const jsi::Value &value,
    bool shouldPersistRemote,
    const jsi::Value &mappingEntries,
    const jsi::Value &remoteFunctionBearingFlag,
    const jsi::Value &fallbackSerializer,
    const jsi::Value &onRemoteFunction,
    bool isDev,
    bool isBundleModeEnabled,
    const RuntimeIdentity &hostIdentity,
    const std::shared_ptr<JSScheduler> &jsScheduler) {
  NativeSerializer serializer(
      rt,
      mappingEntries,
      remoteFunctionBearingFlag,
      fallbackSerializer,
      isDev,
      isBundleModeEnabled,
      hostIdentity,
      jsScheduler);
  auto result = serializer.serializeTopLevel(value, shouldPersistRemote);
  if (serializer.holdsRemoteFunction() && onRemoteFunction.isObject()) {
    onRemoteFunction.getObject(rt).asFunction(rt).call(rt);
  }
  return result;
}

} // namespace worklets
