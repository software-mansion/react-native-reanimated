#pragma once

#include <jsi/jsi.h>
#include <worklets/Tools/UIScheduler.h>
#include <worklets/WorkletRuntime/LazyBundleManager.h>
#include <worklets/WorkletRuntime/RuntimeData.h>

#include <atomic>
#include <concepts>
#include <cstddef>
#include <cstdint>
#include <map>
#include <memory>
#include <mutex>
#include <shared_mutex>
#include <string>
#include <utility>
#include <vector>

namespace worklets {

/**
 * Forward declaration to avoid circular dependencies.
 */
class JSIWorkletsModuleProxy;
class WorkletRuntime;
class SerializableWorklet;
class SerializableRemoteFunction;
class AsyncQueue;

class RuntimeManager : public std::enable_shared_from_this<RuntimeManager> {
 public:
  /** Returns only ready runtimes. A runtime stops being returned when its last owner releases it. */
  std::shared_ptr<WorkletRuntime> getRuntime(uint64_t runtimeId);

  /** Returns only ready runtimes. A runtime stops being returned when its last owner releases it. */
  std::vector<std::shared_ptr<WorkletRuntime>> getAllRuntimes();

  std::shared_ptr<WorkletRuntime> getUIRuntime();

  bool isRuntimeAlive(RuntimeData::RuntimeId runtimeId);

  std::shared_ptr<WorkletRuntime> createWorkletRuntime(
      const std::shared_ptr<const JSIWorkletsModuleProxy> &sourceProxy,
      const std::string &name,
      const std::shared_ptr<SerializableWorklet> &initializer = nullptr,
      const std::shared_ptr<AsyncQueue> &queue = nullptr,
      bool enableEventLoop = true,
      bool enableLocking = true,
      bool enableNetworking = true,
      bool abortable = false);

  std::shared_ptr<WorkletRuntime> createUninitializedUIRuntime(const std::shared_ptr<AsyncQueue> &uiAsyncQueue);

#ifndef NDEBUG
  void propagateModuleUpdate(const std::string &code, const std::string &sourceUrl);

  void propagateLazyBundle(
      const std::string &bundlePathAndQuery,
      std::string &&body,
      const std::shared_ptr<SerializableRemoteFunction> &onEvaluated);
#endif // NDEBUG

  template <std::invocable<> TFn>
  decltype(auto) withRuntimeReadyPaused(TFn &&fn) {
    std::unique_lock lock(runtimeReadyMutex_);
    return std::forward<TFn>(fn)();
  }

  template <std::invocable<bool> TFn>
  void runWhileRuntimeLocked(RuntimeData::RuntimeId runtimeId, TFn &&fn) {
    std::shared_lock lock(weakRuntimesMutex_);
    std::forward<TFn>(fn)(weakRuntimes_.contains(runtimeId));
  }

 private:
  friend class WorkletHermesRuntime;

  void onRuntimeCreated(RuntimeData::RuntimeId runtimeId);

  void onRuntimeDestroyed(RuntimeData::RuntimeId runtimeId);

  uint64_t getNextRuntimeId();

  void onRuntimeReady(const uint64_t runtimeId, const std::shared_ptr<WorkletRuntime> &workletRuntime);

  uint64_t loadLazyBundles(const std::shared_ptr<WorkletRuntime> &workletRuntime);

  /**
   * Marks a new Worker Runtime as ready without letting it miss a lazy chunk.
   * `createWorkletRuntime` evaluates the stored chunks before the initializer
   * runs, but the initializer runs without `runtimeReadyMutex_`. If the RN
   * Runtime finishes an `import()` meanwhile, `propagateLazyBundle` stores the
   * chunk and schedules it only on the runtimes that are already ready, so the
   * new runtime would never receive it and the worklets of that chunk would
   * fail to resolve there. While holding `runtimeReadyMutex_`, this schedules
   * such chunks on the runtime's queue and marks it ready, so every later chunk
   * is scheduled on it by `propagateLazyBundle`. It never waits for the
   * runtime's lock: the initializer may have started timers on the runtime that
   * call back synchronously into the runtime that is creating it. Runtimes
   * without a queue or without locking get no chunks after creation. In release
   * builds it only marks the runtime ready.
   */
  void onRuntimeReady(
      const uint64_t runtimeId,
      const std::shared_ptr<WorkletRuntime> &workletRuntime,
      uint64_t loadedLazyBundleSequence);

  void markRuntimeReady(const uint64_t runtimeId, const std::shared_ptr<WorkletRuntime> &workletRuntime);

#ifndef NDEBUG
  void loadModuleUpdates(const std::shared_ptr<WorkletRuntime> &workletRuntime);

  struct ModuleUpdate {
    std::string sourceUrl;
    std::string code;
  };
#endif // NDEBUG

  std::atomic_uint64_t nextRuntimeId_{RuntimeData::uiRuntimeId + 1};
  std::map<uint64_t, std::weak_ptr<WorkletRuntime>> weakRuntimes_;
  std::shared_mutex weakRuntimesMutex_;
  std::mutex runtimeReadyMutex_;
#ifndef NDEBUG
  LazyBundleManager lazyBundleManager_;
  std::vector<ModuleUpdate> moduleUpdates_;
#endif // NDEBUG
};

} // namespace worklets
