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
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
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
constexpr int kMaxSerializationDepth = 1024;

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

bool isTruthy(jsi::Runtime &rt, const jsi::Value &val) {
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
  if (val.isString()) {
    return !val.getString(rt).utf8(rt).empty();
  }
  if (val.isBigInt()) {
    auto bi = val.getBigInt(rt);
    return !(bi.isInt64(rt) && bi.getInt64(rt) == 0);
  }
  return true;
}

void closeIteratorOnError(jsi::Runtime &rt, jsi::Object &iter) {
  try {
    auto returnVal = iter.getProperty(rt, "return");
    if (returnVal.isObject()) {
      auto returnObj = returnVal.getObject(rt);
      if (returnObj.isFunction(rt)) {
        returnObj.getFunction(rt).callWithThis(rt, iter);
      }
    }
  } catch (...) {
    // Swallow secondary error so the original exception propagates.
  }
}

bool tryNonNegativeIntegerToSizeT(double d, size_t &out) noexcept {
  if (!std::isfinite(d) || d < 0.0 || std::trunc(d) != d ||
      d > static_cast<double>(std::numeric_limits<size_t>::max())) {
    return false;
  }
  if constexpr (sizeof(size_t) >= 8) {
    // On 64-bit platforms, static_cast<double>(SIZE_MAX) rounds up to 2^64,
    // which is out of range for size_t. Reject anything above the largest exact
    // double strictly below 2^64 (0x1.fffffffffffffp+63).
    constexpr double kMaxExactSizeT = 18446744073709549568.0;
    if (d > kMaxExactSizeT) {
      return false;
    }
  }
  out = static_cast<size_t>(d);
  return true;
}

bool tryNonNegativeIntegerToUInt(double d, unsigned int &out) noexcept {
  if (!std::isfinite(d) || d < 0.0 || std::trunc(d) != d ||
      d > static_cast<double>(std::numeric_limits<unsigned int>::max())) {
    return false;
  }
  out = static_cast<unsigned int>(d);
  return true;
}

struct ActiveAncestorGuard {
  std::vector<jsi::Object> *ancestors{nullptr};

  ~ActiveAncestorGuard() {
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
      const jsi::Value &serializableMappingFlag,
      const jsi::Value &remoteFunctionBearingFlag,
      const jsi::Value &cacheRemoteFunctionBearing,
      const jsi::Value &fallbackSerializer,
      bool isBundleModeEnabled,
      const RuntimeIdentity &hostIdentity,
      const std::shared_ptr<JSScheduler> &jsScheduler)
      : rt_(rt),
        serializableMappingFlag_(serializableMappingFlag),
        remoteFunctionBearingFlag_(remoteFunctionBearingFlag),
        cacheRemoteFunctionBearing_(cacheRemoteFunctionBearing),
        fallbackSerializer_(fallbackSerializer),
        isBundleModeEnabled_(isBundleModeEnabled),
        hostIdentity_(hostIdentity),
        jsScheduler_(jsScheduler),
        hasMappingEntries_(mappingEntries.isObject()),
        hasCacheRemoteFunctionBearing_(cacheRemoteFunctionBearing.isObject()),
        hasFallback_(fallbackSerializer.isObject()) {
    if (hasMappingEntries_) {
      mappingEntriesObj_ = mappingEntries.getObject(rt_);
    }
  }

  [[nodiscard]] bool holdsRemoteFunction() const noexcept {
    return remoteFunctionCount_ != 0;
  }

  [[nodiscard]] bool fellBackAtRoot() const noexcept {
    return fellBackAtRoot_;
  }

  jsi::Value serializeTopLevel(const jsi::Value &val, bool shouldPersistRemote) {
    if (val.isObject()) {
      auto obj = val.getObject(rt_);
      if (obj.hasNativeState<SerializableJSRef>(rt_)) {
        auto serializable = obj.getNativeState<SerializableJSRef>(rt_)->value();
        const bool isRemoteFn = serializable->valueType() == Serializable::ValueType::RemoteFunctionType;
        if (isRemoteFn) {
          ++remoteFunctionCount_;
        }
        if (hasMappingEntries_) {
          getWeakMapSet().callWithThis(
              rt_, *mappingEntriesObj_, val, isRemoteFn ? remoteFunctionBearingFlag_ : serializableMappingFlag_);
        }
        return jsi::Value(rt_, obj);
      }
    }

    auto serializable = serializeValue(val, shouldPersistRemote, 0, /*skipCacheLookup=*/hasMappingEntries_);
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

  jsi::Function &getCacheRemoteFunctionBearing() {
    if (!cacheRemoteFunctionBearingFn_.has_value()) {
      cacheRemoteFunctionBearingFn_ = cacheRemoteFunctionBearing_.getObject(rt_).asFunction(rt_);
    }
    return *cacheRemoteFunctionBearingFn_;
  }

  void ensureObjectBuiltins() {
    if (!objectGetPrototypeOf_.has_value()) {
      auto objectCtor = rt_.global().getPropertyAsObject(rt_, "Object");
      objectGetPrototypeOf_ = objectCtor.getPropertyAsFunction(rt_, "getPrototypeOf");
      objectKeys_ = objectCtor.getPropertyAsFunction(rt_, "keys");
      objectPrototype_ = objectCtor.getProperty(rt_, "prototype");
    }
  }

  jsi::Value getPrototypeOf(const jsi::Value &val) {
    ensureObjectBuiltins();
    return objectGetPrototypeOf_->call(rt_, val);
  }

  jsi::Array getOwnEnumerableKeys(const jsi::Value &val) {
    ensureObjectBuiltins();
    return objectKeys_->call(rt_, val).asObject(rt_).asArray(rt_);
  }

  bool isPlainJSObject(const jsi::Value &proto) {
    ensureObjectBuiltins();
    return jsi::Value::strictEquals(rt_, proto, *objectPrototype_);
  }

  const jsi::PropNameID &getSymbolIterator() {
    if (!symbolIterator_.has_value()) {
      auto symbolCtor = rt_.global().getPropertyAsObject(rt_, "Symbol");
      auto iterSym = symbolCtor.getProperty(rt_, "iterator").asSymbol(rt_);
      symbolIterator_ = jsi::PropNameID::forSymbol(rt_, iterSym);
    }
    return *symbolIterator_;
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

  const jsi::Value &getArrayPrototypeMap() {
    if (!arrayPrototypeMap_.has_value()) {
      auto arrayCtor = rt_.global().getPropertyAsObject(rt_, "Array");
      auto arrayProto = arrayCtor.getPropertyAsObject(rt_, "prototype");
      arrayPrototypeMap_ = arrayProto.getProperty(rt_, "map");
    }
    return *arrayPrototypeMap_;
  }

  const jsi::Value &getMapPrototypeEntries() {
    if (!mapPrototypeEntries_.has_value()) {
      auto mapProto = getMapCtor().getPropertyAsObject(rt_, "prototype");
      mapPrototypeEntries_ = mapProto.getProperty(rt_, "entries");
    }
    return *mapPrototypeEntries_;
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

    jsi::Value cloneVal = jsi::Value::undefined();
    if (hasMappingEntries_ && res.isObject()) {
      auto resObj = res.getObject(rt_);
      if (resObj.isArray(rt_)) {
        auto pair = resObj.getArray(rt_);
        if (pair.size(rt_) >= 2) {
          cloneVal = pair.getValueAtIndex(rt_, 0);
          if (isTruthy(rt_, pair.getValueAtIndex(rt_, 1))) {
            ++remoteFunctionCount_;
          }
        }
      }
    }
    if (cloneVal.isUndefined()) {
      cloneVal = std::move(res);
    }

    if (depth == 0) {
      fellBackAtRoot_ = true;
      directReturn_ = std::move(cloneVal);
      return nullptr;
    }
    return extractSerializableOrThrow(rt_, cloneVal);
  }

  std::shared_ptr<Serializable>
  tryLookupCache(const jsi::Object &obj, const jsi::Value &val, bool shouldPersistRemote, int depth) {
    if (hasMappingEntries_) {
      auto cached = getWeakMapGet().callWithThis(rt_, *mappingEntriesObj_, val);
      if (!cached.isUndefined()) {
        if (cached.isSymbol()) {
          if (jsi::Value::strictEquals(rt_, cached, remoteFunctionBearingFlag_)) {
            ++remoteFunctionCount_;
          }
          if (obj.hasNativeState<SerializableJSRef>(rt_)) {
            return obj.getNativeState<SerializableJSRef>(rt_)->value();
          }
          return serializeViaFallback(val, shouldPersistRemote, depth);
        }
        if (cached.isObject()) {
          auto cachedObj = cached.getObject(rt_);
          if (cachedObj.hasNativeState<SerializableJSRef>(rt_)) {
            return cachedObj.getNativeState<SerializableJSRef>(rt_)->value();
          }
          // RemoteFunctionBearingEntry or other non-SerializableRef entry: delegate to JS
          // so deref() + functionsSeen tracking + re-serialization on release match upstream.
          return serializeViaFallback(val, shouldPersistRemote, depth);
        }
      }
    }

    if (obj.hasNativeState<SerializableJSRef>(rt_)) {
      auto serializable = obj.getNativeState<SerializableJSRef>(rt_)->value();
      if (serializable->valueType() == Serializable::ValueType::RemoteFunctionType) {
        ++remoteFunctionCount_;
      }
      return serializable;
    }

    return nullptr;
  }

  void cacheValue(
      const jsi::Value &val,
      const std::shared_ptr<Serializable> &serialized,
      bool shouldPersistRemote,
      uint64_t beforeRemoteCount,
      int depth,
      bool isRemoteFunction = false) {
    if (!hasMappingEntries_ || serialized == nullptr) {
      return;
    }
    auto ref = SerializableJSRef::newNativeStateObject(rt_, serialized);
    const bool holdsFunction = isRemoteFunction || (remoteFunctionCount_ != beforeRemoteCount);
    if (holdsFunction) {
      if (hasCacheRemoteFunctionBearing_) {
        getCacheRemoteFunctionBearing().call(
            rt_, val, ref, jsi::Value(shouldPersistRemote), jsi::Value(isRemoteFunction));
      }
    } else {
      getWeakMapSet().callWithThis(rt_, *mappingEntriesObj_, val, ref);
      getWeakMapSet().callWithThis(rt_, *mappingEntriesObj_, ref, serializableMappingFlag_);
    }
    if (depth == 0) {
      directReturn_ = jsi::Value(rt_, std::move(ref));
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

    auto obj = val.getObject(rt_);

    // 0. Cache lookup BEFORE cycle/depth checks
    if (!skipCacheLookup) {
      if (auto cached = tryLookupCache(obj, val, shouldPersistRemote, depth)) {
        return cached;
      }
    }

    // Cycle detection (active ancestor stack) separate from recursion safety limit
    ActiveAncestorGuard cycleGuard;
    if (depth >= kCycleDepthThreshold) {
      for (const auto &ancestor : activeAncestors_) {
        if (jsi::Object::strictEquals(rt_, ancestor, obj)) {
          throw jsi::JSError(
              rt_, "[Worklets] Trying to convert a cyclic object to a serializable. This is not supported.");
        }
      }
      if (depth >= kMaxSerializationDepth) {
        throw jsi::JSError(
            rt_, "[Worklets] Maximum serialization depth exceeded while converting object to a serializable.");
      }
      activeAncestors_.push_back(val.getObject(rt_));
      cycleGuard.ancestors = &activeAncestors_;
    }

    const uint64_t beforeRemoteCount = remoteFunctionCount_;

    // 1. Array
    if (obj.isArray(rt_)) {
      if (!jsi::Value::strictEquals(rt_, obj.getProperty(rt_, "map"), getArrayPrototypeMap())) {
        return serializeViaFallback(val, shouldPersistRemote, depth);
      }
      auto arr = obj.getArray(rt_);
      const size_t len = arr.size(rt_);
      std::vector<std::shared_ptr<Serializable>> elements;
      elements.reserve(len);
      for (size_t i = 0; i < len; ++i) {
        auto elemVal = arr.getValueAtIndex(rt_, i);
        elements.push_back(serializeValue(elemVal, shouldPersistRemote, depth + 1));
      }
      std::shared_ptr<Serializable> result;
      if (shouldPersistRemote) {
        result = std::make_shared<RetainingSerializable<SerializableArray>>(rt_, std::move(elements));
      } else {
        result = std::make_shared<SerializableArray>(std::move(elements));
      }
      cacheValue(val, result, shouldPersistRemote, beforeRemoteCount, depth);
      return result;
    }

    // 2. Function (Import, RemoteFunction, Worklet, HostFunction, JS function)
    if (obj.isFunction(rt_)) {
      return serializeFunction(obj, val, shouldPersistRemote, beforeRemoteCount, depth);
    }

    // 3. HostObject
    if (obj.isHostObject(rt_)) {
      auto result = std::make_shared<SerializableHostObject>(rt_, obj.getHostObject(rt_));
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
    }

    // 4. ArrayBuffer
    if (obj.isArrayBuffer(rt_)) {
      auto result = std::make_shared<SerializableArrayBuffer>(rt_, obj.getArrayBuffer(rt_));
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
    }

    // 5. Prototype-based dispatch
    auto proto = getPrototypeOf(val);

    // 5a. Plain JS Object (most common case)
    if (isPlainJSObject(proto)) {
      auto result = serializePlainObject(obj, val, shouldPersistRemote, depth);
      cacheValue(val, result, shouldPersistRemote, beforeRemoteCount, depth);
      return result;
    }

    // 5b. TurboModuleLike (prototype is a HostObject): delegate to JS fallback
    if (proto.isObject() && proto.getObject(rt_).isHostObject(rt_)) {
      return serializeViaFallback(val, shouldPersistRemote, depth);
    }

    // 5c. Set
    if (obj.instanceOf(rt_, getSetCtor())) {
      auto result = serializeSet(obj, depth);
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
    }

    // 5d. Map
    if (obj.instanceOf(rt_, getMapCtor())) {
      auto entriesVal = obj.getProperty(rt_, "entries");
      if (!jsi::Value::strictEquals(rt_, entriesVal, getMapPrototypeEntries())) {
        return serializeViaFallback(val, shouldPersistRemote, depth);
      }
      auto result = serializeMap(obj, entriesVal.asObject(rt_).asFunction(rt_), depth);
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
    }

    // 5e. RegExp
    if (obj.instanceOf(rt_, getRegExpCtor())) {
      auto source = obj.getProperty(rt_, "source").asString(rt_).utf8(rt_);
      auto flags = obj.getProperty(rt_, "flags").asString(rt_).utf8(rt_);
      auto result = std::make_shared<SerializableRegExp>(source, flags);
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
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
      auto result = std::make_shared<SerializableError>(name, message, stack);
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
    }

    // 5g. ArrayBufferView (TypedArrays & DataView)
    if (isArrayBufferView(val)) {
      auto result = serializeArrayBufferView(obj);
      cacheValue(val, result, false, beforeRemoteCount, depth);
      return result;
    }

    // 5h. Custom serializables / unsupported types: delegate to JS fallback
    return serializeViaFallback(val, shouldPersistRemote, depth);
  }

  std::shared_ptr<Serializable>
  serializePlainObject(const jsi::Object &obj, const jsi::Value &val, bool shouldPersistRemote, int depth) {
    // Match Object.entries semantics: own enumerable string-keyed properties only,
    // snapshotting all property values before recursing into child serialization.
    auto keys = getOwnEnumerableKeys(val);
    const size_t size = keys.size(rt_);
    std::vector<std::pair<std::string, jsi::Value>> snapshot;
    snapshot.reserve(size);
    for (size_t i = 0; i < size; ++i) {
      auto key = keys.getValueAtIndex(rt_, i).asString(rt_);
      auto propVal = obj.getProperty(rt_, key);
      snapshot.emplace_back(key.utf8(rt_), std::move(propVal));
    }

    std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data;
    data.reserve(size);
    for (auto &[keyUtf8, propVal] : snapshot) {
      data.emplace_back(std::move(keyUtf8), serializeValue(propVal, shouldPersistRemote, depth + 1));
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

  std::shared_ptr<Serializable> serializeFunction(
      const jsi::Object &obj,
      const jsi::Value &val,
      bool shouldPersistRemote,
      uint64_t beforeRemoteCount,
      int depth) {
    if (isBundleModeEnabled_) {
      auto bundleData = obj.getProperty(rt_, "__bundleData");
      if (bundleData.isObject()) {
        auto bd = bundleData.getObject(rt_);
        const double source = bd.getProperty(rt_, "source").asNumber();
        auto imported = bd.getProperty(rt_, "imported").asString(rt_);
        auto result = std::make_shared<SerializableImport>(rt_, source, imported);
        cacheValue(val, result, false, beforeRemoteCount, depth);
        return result;
      }
    }

    auto workletHash = obj.getProperty(rt_, "__workletHash");
    if (isTruthy(rt_, workletHash)) {
      auto result = serializeWorklet(obj, workletHash, shouldPersistRemote, depth);
      cacheValue(val, result, shouldPersistRemote, beforeRemoteCount, depth);
      return result;
    }

    auto fun = obj.getFunction(rt_);
    if (fun.isHostFunction(rt_)) {
      ++remoteFunctionCount_;
      unsigned int paramCount = 0u;
      auto lenVal = fun.getProperty(rt_, "length");
      if (lenVal.isNumber()) {
        tryNonNegativeIntegerToUInt(lenVal.getNumber(), paramCount);
      }
      auto result = std::make_shared<SerializableHostFunction>(fun.getHostFunction(rt_), "", paramCount);
      cacheValue(val, result, false, beforeRemoteCount, depth, /*isRemoteFunction=*/true);
      return result;
    }

    if (!isBundleModeEnabled_ && !hostIdentity_.isRNRuntime()) {
      throw std::runtime_error(
          "[Worklets] Cloning remote functions from Worklet Runtimes is only available in Bundle Mode.");
    }

    ++remoteFunctionCount_;
    auto result = std::make_shared<SerializableRemoteFunction>(
        "", std::move(fun), hostIdentity_, hostIdentity_.isRNRuntime() ? jsScheduler_ : nullptr);
    cacheValue(val, result, false, beforeRemoteCount, depth, /*isRemoteFunction=*/true);
    return result;
  }

  std::shared_ptr<Serializable>
  serializeWorklet(const jsi::Object &obj, const jsi::Value &workletHash, bool shouldPersistRemote, int depth) {
    // Only strip __stackDetails on worklet functions, never on plain functions.
    auto stackDetails = obj.getProperty(rt_, "__stackDetails");
    if (isTruthy(rt_, stackDetails)) {
      obj.deleteProperty(rt_, "__stackDetails");
    }

    std::vector<std::pair<std::string, std::shared_ptr<Serializable>>> data;
    data.reserve(3);
    data.emplace_back("__workletHash", serializeValue(workletHash, shouldPersistRemote, depth + 1));

    auto closureVal = obj.getProperty(rt_, "__closure");
    if (!closureVal.isUndefined()) {
      data.emplace_back("__closure", serializeValue(closureVal, shouldPersistRemote, depth + 1));
    }

    auto initDataVal = obj.getProperty(rt_, "__initData");
    if (!initDataVal.isUndefined()) {
      // Retain __initData so worklet code/sourceMap/location are deserialized once.
      data.emplace_back("__initData", serializeValue(initDataVal, true, depth + 1));
    }

    if (hostIdentity_.isRNRuntime() || isBundleModeEnabled_) {
      return std::make_shared<RetainingSerializable<SerializableWorklet>>(rt_, std::move(data));
    }
    return std::make_shared<SerializableWorklet>(rt_, std::move(data));
  }

  std::shared_ptr<Serializable> serializeSet(const jsi::Object &obj, int depth) {
    std::vector<std::shared_ptr<Serializable>> elements;

    // Consume Set iterator synchronously via [Symbol.iterator]() + next() with zero escaped callbacks.
    auto iterFn = obj.getProperty(rt_, getSymbolIterator()).asObject(rt_).asFunction(rt_);
    auto iter = iterFn.callWithThis(rt_, obj).asObject(rt_);
    auto nextFn = iter.getPropertyAsFunction(rt_, "next");
    while (true) {
      auto step = nextFn.callWithThis(rt_, iter).asObject(rt_);
      if (isTruthy(rt_, step.getProperty(rt_, "done"))) {
        break;
      }
      auto elemVal = step.getProperty(rt_, "value");
      try {
        elements.push_back(serializeValue(elemVal, false, depth + 1));
      } catch (...) {
        closeIteratorOnError(rt_, iter);
        throw;
      }
    }
    return std::make_shared<SerializableSet>(std::move(elements));
  }

  std::shared_ptr<Serializable> serializeMap(const jsi::Object &obj, const jsi::Function &entriesFn, int depth) {
    std::vector<std::pair<std::shared_ptr<Serializable>, std::shared_ptr<Serializable>>> entries;

    // Consume Map iterator synchronously via entries() + next() with zero escaped callbacks.
    auto iter = entriesFn.callWithThis(rt_, obj).asObject(rt_);
    auto nextFn = iter.getPropertyAsFunction(rt_, "next");
    while (true) {
      auto step = nextFn.callWithThis(rt_, iter).asObject(rt_);
      if (isTruthy(rt_, step.getProperty(rt_, "done"))) {
        break;
      }
      auto stepVal = step.getProperty(rt_, "value");
      try {
        auto pairObj = stepVal.asObject(rt_);
        jsi::Value keyVal = jsi::Value::undefined();
        jsi::Value valVal = jsi::Value::undefined();
        if (pairObj.isArray(rt_)) {
          auto pairArr = pairObj.getArray(rt_);
          const size_t pairLen = pairArr.size(rt_);
          if (pairLen > 0) {
            keyVal = pairArr.getValueAtIndex(rt_, 0);
          }
          if (pairLen > 1) {
            valVal = pairArr.getValueAtIndex(rt_, 1);
          }
        } else {
          keyVal = pairObj.getProperty(rt_, "0");
          valVal = pairObj.getProperty(rt_, "1");
        }
        auto key = serializeValue(keyVal, false, depth + 1);
        auto val = serializeValue(valVal, false, depth + 1);
        entries.emplace_back(std::move(key), std::move(val));
      } catch (...) {
        closeIteratorOnError(rt_, iter);
        throw;
      }
    }
    return std::make_shared<SerializableMap>(std::move(entries));
  }

  std::shared_ptr<Serializable> serializeArrayBufferView(const jsi::Object &obj) {
    auto ctor = obj.getPropertyAsObject(rt_, "constructor");
    auto typeName = ctor.getProperty(rt_, "name").asString(rt_).utf8(rt_);
    if (!isValidArrayViewName(typeName)) {
      throw jsi::JSError(rt_, "[Worklets] Invalid array view name `" + typeName + "`.");
    }

    auto bufVal = obj.getProperty(rt_, "buffer");
    if (!bufVal.isObject()) {
      throw jsi::JSError(rt_, "[Worklets] Expected ArrayBufferView.buffer to be an ArrayBuffer.");
    }
    auto bufObj = bufVal.getObject(rt_);
    if (!bufObj.isArrayBuffer(rt_)) {
      throw jsi::JSError(rt_, "[Worklets] Expected ArrayBufferView.buffer to be an ArrayBuffer.");
    }
    auto buffer = bufObj.getArrayBuffer(rt_);

    size_t byteOffset = 0;
    auto byteOffsetVal = obj.getProperty(rt_, "byteOffset");
    if (!byteOffsetVal.isNumber() || !tryNonNegativeIntegerToSizeT(byteOffsetVal.getNumber(), byteOffset)) {
      throw jsi::JSError(rt_, "[Worklets] Invalid ArrayBufferView byteOffset.");
    }

    size_t length = 0;
    auto lengthVal = obj.getProperty(rt_, typeName == "DataView" ? "byteLength" : "length");
    if (!lengthVal.isNumber() || !tryNonNegativeIntegerToSizeT(lengthVal.getNumber(), length)) {
      throw jsi::JSError(rt_, "[Worklets] Invalid ArrayBufferView length.");
    }

    return std::make_shared<SerializableArrayBuffer>(rt_, buffer, ArrayBufferMetadata{typeName, byteOffset, length});
  }

  jsi::Runtime &rt_;
  const jsi::Value &serializableMappingFlag_;
  const jsi::Value &remoteFunctionBearingFlag_;
  const jsi::Value &cacheRemoteFunctionBearing_;
  const jsi::Value &fallbackSerializer_;
  bool isBundleModeEnabled_;
  const RuntimeIdentity &hostIdentity_;
  const std::shared_ptr<JSScheduler> &jsScheduler_;
  bool hasMappingEntries_;
  bool hasCacheRemoteFunctionBearing_;
  bool hasFallback_;
  uint64_t remoteFunctionCount_{0};
  bool fellBackAtRoot_{false};
  std::optional<jsi::Value> directReturn_;

  std::optional<jsi::Object> mappingEntriesObj_;
  std::optional<jsi::Function> weakMapGet_;
  std::optional<jsi::Function> weakMapSet_;
  std::optional<jsi::Function> cacheRemoteFunctionBearingFn_;
  std::optional<jsi::Function> objectGetPrototypeOf_;
  std::optional<jsi::Function> objectKeys_;
  std::optional<jsi::Value> objectPrototype_;
  std::optional<jsi::PropNameID> symbolIterator_;
  std::optional<jsi::Function> setCtor_;
  std::optional<jsi::Function> mapCtor_;
  std::optional<jsi::Value> arrayPrototypeMap_;
  std::optional<jsi::Value> mapPrototypeEntries_;
  std::optional<jsi::Function> regExpCtor_;
  std::optional<jsi::Function> errorCtor_;
  std::optional<jsi::Object> arrayBufferCtor_;
  std::optional<jsi::Function> arrayBufferIsView_;
  std::optional<jsi::Function> fallbackFn_;

  std::vector<jsi::Object> activeAncestors_;
};

} // namespace

jsi::Value makeSerializableNative(
    jsi::Runtime &rt,
    const jsi::Value &value,
    bool shouldPersistRemote,
    const jsi::Value &mappingEntries,
    const jsi::Value &serializableMappingFlag,
    const jsi::Value &remoteFunctionBearingFlag,
    const jsi::Value &cacheRemoteFunctionBearing,
    const jsi::Value &fallbackSerializer,
    const jsi::Value &onRemoteFunction,
    bool isBundleModeEnabled,
    const RuntimeIdentity &hostIdentity,
    const std::shared_ptr<JSScheduler> &jsScheduler) {
  NativeSerializer serializer(
      rt,
      mappingEntries,
      serializableMappingFlag,
      remoteFunctionBearingFlag,
      cacheRemoteFunctionBearing,
      fallbackSerializer,
      isBundleModeEnabled,
      hostIdentity,
      jsScheduler);
  auto result = serializer.serializeTopLevel(value, shouldPersistRemote);
  if (serializer.holdsRemoteFunction() && !serializer.fellBackAtRoot() && onRemoteFunction.isObject()) {
    onRemoteFunction.getObject(rt).asFunction(rt).call(rt);
  }
  return result;
}

} // namespace worklets
