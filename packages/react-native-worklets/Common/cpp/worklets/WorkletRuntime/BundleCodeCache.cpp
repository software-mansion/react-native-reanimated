#include <worklets/WorkletRuntime/BundleCodeCache.h>
#include <worklets/WorkletRuntime/RuntimeData.h>

#include <cstdint>
#include <new>
#include <string>
#include <utility>

using namespace facebook;

namespace worklets {

#ifndef NDEBUG
namespace {

jsi::Value makeUnresolvableWorkletThrower(jsi::Runtime &rt, double workletHash, const std::string &originalError) {
  auto message = "[Worklets] Unable to resolve worklet with hash " +
      std::to_string(static_cast<int64_t>(workletHash)) +
      ". If the worklet is defined in a lazily loaded module, load the module with `import()` on the RN Runtime "
      "first. Try reloading the app. Original error: " +
      originalError;
  return jsi::Function::createFromHostFunction(
      rt,
      jsi::PropNameID::forAscii(rt, "unresolvableWorklet"),
      0,
      [message = std::move(message)](jsi::Runtime &callRt, const jsi::Value &, const jsi::Value *, size_t)
          -> jsi::Value { throw jsi::JSError(callRt, message); });
}

} // namespace
#endif // NDEBUG

RuntimeBundleCodeCache::~RuntimeBundleCodeCache() {
  clearRuntimeAware();
}

void RuntimeBundleCodeCache::clearWhileAlive() {
  codeCache_.clear();
  metroRequire_ = jsi::Value::undefined();
#ifndef NDEBUG
  defaultValueUnpacker_ = jsi::Value::undefined();
#endif // NDEBUG
}

void RuntimeBundleCodeCache::clearEntriesWhileAlive() {
  codeCache_.clear();
}

void RuntimeBundleCodeCache::clearRuntimeAware() {
  if (codeCache_.empty() && metroRequire_.isUndefined()
#ifndef NDEBUG
      && defaultValueUnpacker_.isUndefined()
#endif // NDEBUG
  ) {
    return;
  }
  runWhileOwnerLocked(owner_, [this](bool isAlive) {
    for (auto &[hash, val] : codeCache_) {
      if (!val.isUndefined()) {
        if (isAlive) {
          val.~Value();
        }
        new (&val) jsi::Value(jsi::Value::undefined());
      }
    }
    codeCache_.clear();
    if (!metroRequire_.isUndefined()) {
      if (isAlive) {
        metroRequire_.~Value();
      }
      new (&metroRequire_) jsi::Value(jsi::Value::undefined());
    }
#ifndef NDEBUG
    if (!defaultValueUnpacker_.isUndefined()) {
      if (isAlive) {
        defaultValueUnpacker_.~Value();
      }
      new (&defaultValueUnpacker_) jsi::Value(jsi::Value::undefined());
    }
#endif // NDEBUG
  });
}

#ifndef NDEBUG
void RuntimeBundleCodeCache::captureDefaultValueUnpacker(jsi::Runtime &rt) {
  auto unpacker = rt.global().getProperty(rt, "__valueUnpacker");
  if (!unpacker.isUndefined()) {
    defaultValueUnpacker_ = std::move(unpacker);
  }
}

bool RuntimeBundleCodeCache::hasCustomValueUnpacker(jsi::Runtime &rt) {
  auto current = rt.global().getProperty(rt, "__valueUnpacker");
  if (current.isUndefined()) {
    return false;
  }
  if (defaultValueUnpacker_.isUndefined()) {
    defaultValueUnpacker_ = std::move(current);
    return false;
  }
  return !jsi::Value::strictEquals(rt, current, defaultValueUnpacker_);
}
#endif // NDEBUG

jsi::Value RuntimeBundleCodeCache::unpackWorklet(
    jsi::Runtime &rt,
    double workletHash,
    const std::shared_ptr<Serializable> &closure) {
  auto it = codeCache_.find(workletHash);
  if (it == codeCache_.end()) {
    if (metroRequire_.isUndefined()) [[unlikely]] {
      auto r = rt.global().getProperty(rt, "__r");
      if (!r.isObject() || !r.asObject(rt).isFunction(rt)) [[unlikely]] {
        throw jsi::JSError(rt, "[Worklets] Metro require `__r` is not available in Bundle Mode.");
      }
      metroRequire_ = std::move(r);
    }

#ifndef NDEBUG
    jsi::Value exportedWorklet;
    try {
      auto moduleExports = metroRequire_.getObject(rt).getFunction(rt).call(rt, workletHash);
      exportedWorklet = moduleExports.asObject(rt).getProperty(rt, "default");
    } catch (const jsi::JSError &e) {
      return makeUnresolvableWorkletThrower(rt, workletHash, e.getMessage());
    }
    auto [insertedIt, _] = codeCache_.emplace(workletHash, std::move(exportedWorklet));
    it = insertedIt;
#else
    auto moduleExports = metroRequire_.getObject(rt).getFunction(rt).call(rt, workletHash);
    auto exportedWorklet = moduleExports.asObject(rt).getProperty(rt, "default");
    auto [insertedIt, _] = codeCache_.emplace(workletHash, std::move(exportedWorklet));
    it = insertedIt;
#endif // NDEBUG
  }

  if (!closure) {
    // Closure-free Bundle Mode worklet: return cached exported function directly.
    return jsi::Value(rt, it->second);
  }

  // Copy the factory handle before materializing `closure`, because recursive
  // unpacking of nested worklets inside `closure` may insert into `codeCache_`
  // and rehash the map (invalidating `it`).
  jsi::Value factoryVal(rt, it->second);
  jsi::Value closureVal = closure->toJSValue(rt);

#ifndef NDEBUG
  try {
    return factoryVal.asObject(rt).asFunction(rt).call(rt, closureVal);
  } catch (const jsi::JSError &e) {
    return makeUnresolvableWorkletThrower(rt, workletHash, e.getMessage());
  }
#else
  return factoryVal.getObject(rt).getFunction(rt).call(rt, closureVal);
#endif // NDEBUG
}

std::shared_ptr<RuntimeBundleCodeCache> installBundleCodeCache(jsi::Runtime &rt, RuntimeIdentity owner) {
  auto cache = std::make_shared<RuntimeBundleCodeCache>(std::move(owner));
#ifndef NDEBUG
  cache->captureDefaultValueUnpacker(rt);
#endif // NDEBUG
  rt.setRuntimeData(RuntimeData::bundleCodeCacheUUID, cache);
  return cache;
}

std::shared_ptr<RuntimeBundleCodeCache> findBundleCodeCache(jsi::Runtime &rt) {
  auto data = rt.getRuntimeData(RuntimeData::bundleCodeCacheUUID);
  if (!data) {
    return nullptr;
  }
  return std::static_pointer_cast<RuntimeBundleCodeCache>(std::move(data));
}

#ifndef NDEBUG
void clearBundleCodeCacheEntries(jsi::Runtime &rt) {
  if (auto cache = findBundleCodeCache(rt)) {
    cache->clearEntriesWhileAlive();
  }
}
#endif // NDEBUG

} // namespace worklets
