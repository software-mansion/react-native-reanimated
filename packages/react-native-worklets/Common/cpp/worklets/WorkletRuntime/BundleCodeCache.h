#pragma once

#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/WorkletRuntime/RuntimeIdentity.h>

#include <memory>
#include <unordered_map>

namespace worklets {

/**
 * Per-runtime C++ cache for Bundle Mode worklet unpacking.
 *
 * Caches Metro's `__r` function and resolved worklet module default exports
 * (`__r(workletHash).default`) for a single `jsi::Runtime`.
 *
 * Ownership & teardown safety:
 * - Attached to the `jsi::Runtime` via `RuntimeData::bundleCodeCacheUUID` only
 *   when Bundle Mode is enabled.
 * - Cleared explicitly in `WorkletRuntime::~WorkletRuntime()` while the runtime
 *   is still alive and locked (`clearWhileAlive()`), and in
 *   `WorkletsModuleProxy::~WorkletsModuleProxy()` via `clearRuntimeAware()` so
 *   zero dangling JSI handles ever survive past runtime destruction.
 */
class RuntimeBundleCodeCache {
 public:
  explicit RuntimeBundleCodeCache(RuntimeIdentity owner) : owner_(std::move(owner)) {}

  ~RuntimeBundleCodeCache();

  RuntimeBundleCodeCache(const RuntimeBundleCodeCache &) = delete;
  RuntimeBundleCodeCache &operator=(const RuntimeBundleCodeCache &) = delete;

  /**
   * Unpacks a Bundle Mode worklet directly in C++ without going through the JS
   * `bundleValueUnpacker` trampoline.
   *
   * - Closure-free worklets (`closure == nullptr`): returns the cached exported
   *   function directly.
   * - Closure-capturing worklets (`closure != nullptr`): materializes the
   *   closure array and invokes the cached factory directly in C++.
   */
  facebook::jsi::Value unpackWorklet(
      facebook::jsi::Runtime &rt,
      double workletHash,
      const std::shared_ptr<Serializable> &closure);

  /**
   * Clears all cached JSI handles while the owning runtime is guaranteed alive
   * and locked (used by `WorkletRuntime::~WorkletRuntime()`).
   */
  void clearWhileAlive();

  /**
   * Clears only cached module exports while keeping `metroRequire_` (used on
   * DEV HMR module updates while the runtime is alive and locked).
   */
  void clearEntriesWhileAlive();

  /**
   * Clears all cached JSI handles safely even if the owning runtime is already
   * dead (used by `WorkletsModuleProxy::~WorkletsModuleProxy()` and destructor).
   */
  void clearRuntimeAware();

#ifndef NDEBUG
  /**
   * Captures the initial `globalThis.__valueUnpacker` installed by Bundle Mode.
   */
  void captureDefaultValueUnpacker(facebook::jsi::Runtime &rt);

  /**
   * Returns true in DEV builds when `globalThis.__valueUnpacker` has been
   * replaced (e.g., by tests), so callers can fall back to the JS unpacker.
   */
  bool hasCustomValueUnpacker(facebook::jsi::Runtime &rt);
#endif // NDEBUG

 private:
  RuntimeIdentity owner_;
  facebook::jsi::Value metroRequire_{facebook::jsi::Value::undefined()};
  std::unordered_map<double, facebook::jsi::Value> codeCache_;
#ifndef NDEBUG
  facebook::jsi::Value defaultValueUnpacker_{facebook::jsi::Value::undefined()};
#endif // NDEBUG
};

std::shared_ptr<RuntimeBundleCodeCache> installBundleCodeCache(
    facebook::jsi::Runtime &rt,
    RuntimeIdentity owner);

std::shared_ptr<RuntimeBundleCodeCache> findBundleCodeCache(facebook::jsi::Runtime &rt);

#ifndef NDEBUG
void clearBundleCodeCacheEntries(facebook::jsi::Runtime &rt);
#endif // NDEBUG

} // namespace worklets
