#include <worklets/NativeModules/JSIWorkletsModuleProxy.h>
#include <worklets/WorkletRuntime/BundleCodeCache.h>
#include <worklets/WorkletRuntime/RuntimeData.h>
#include <worklets/WorkletRuntime/RuntimeManager.h>
#include <worklets/WorkletRuntime/WorkletRuntime.h>

#include <worklets/Compat/ReactNativeDebug.h>

#ifdef ANDROID
#include <fbjni/fbjni.h>
#endif // ANDROID

#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace worklets {

namespace {

void deleteOnNewThread(std::unique_ptr<WorkletRuntime> workletRuntime) {
  std::thread([workletRuntime = std::move(workletRuntime)]() mutable {
#ifdef ANDROID
    jni::ThreadScope::WithClassLoader([&workletRuntime] { workletRuntime.reset(); });
#else
    workletRuntime.reset();
#endif // ANDROID
  }).detach();
}

#ifndef NDEBUG
struct BundleCodeCacheInvalidationGuard {
  jsi::Runtime &rt;
  ~BundleCodeCacheInvalidationGuard() {
    clearBundleCodeCacheEntries(rt);
  }
};

void evaluateModuleUpdate(
    const std::shared_ptr<WorkletRuntime> &workletRuntime,
    const std::string &code,
    const std::string &sourceUrl) {
  workletRuntime->runSync([&code, &sourceUrl](jsi::Runtime &rt) -> void {
    clearBundleCodeCacheEntries(rt);
    const BundleCodeCacheInvalidationGuard guard{rt};
    const auto buffer = std::make_shared<jsi::StringBuffer>(code);
    rt.evaluateJavaScript(buffer, sourceUrl);
  });
}
#endif // NDEBUG

} // namespace

std::shared_ptr<WorkletRuntime> RuntimeManager::getRuntime(uint64_t runtimeId) {
  std::shared_lock lock(weakRuntimesMutex_);
  if (weakRuntimes_.contains(runtimeId)) {
    return weakRuntimes_.at(runtimeId).lock();
  }
  return nullptr;
}

std::vector<std::shared_ptr<WorkletRuntime>> RuntimeManager::getAllRuntimes() {
  std::shared_lock lock(weakRuntimesMutex_);

  std::vector<std::shared_ptr<WorkletRuntime>> runtimes;
  runtimes.reserve(weakRuntimes_.size());

  for (const auto &[id, weakRuntime] : weakRuntimes_) {
    if (auto runtime = weakRuntime.lock()) {
      runtimes.push_back(runtime);
    }
  }

  lock.unlock();
  std::erase_if(runtimes, [](const auto &runtime) { return runtime->isAborted(); });
  return runtimes;
}

std::shared_ptr<WorkletRuntime> RuntimeManager::getUIRuntime() {
  return getRuntime(RuntimeData::uiRuntimeId);
}

std::optional<std::string> RuntimeManager::getAbortedRuntimeName(RuntimeData::RuntimeId runtimeId) {
  std::shared_lock lock(weakRuntimesMutex_);
  const auto it = abortedRuntimeNames_.find(runtimeId);
  return it != abortedRuntimeNames_.end() ? std::optional(it->second) : std::nullopt;
}

bool RuntimeManager::isRuntimeAlive(RuntimeData::RuntimeId runtimeId) {
  std::shared_lock lock(weakRuntimesMutex_);
  return weakRuntimes_.contains(runtimeId);
}

std::shared_ptr<WorkletRuntime> RuntimeManager::createWorkletRuntime(
    const std::shared_ptr<const JSIWorkletsModuleProxy> &sourceProxy,
    const std::string &name,
    const std::shared_ptr<SerializableWorklet> &initializer,
    const std::shared_ptr<AsyncQueue> &queue,
    bool enableEventLoop,
    bool enableLocking,
    bool enableNetworking,
    bool abortable) {
  const auto runtimeId = getNextRuntimeId();

  const auto workletRuntime = std::shared_ptr<WorkletRuntime>(
      new WorkletRuntime(
          runtimeId,
          weak_from_this(),
          RuntimeData::RuntimeKind::Worker,
          name,
          queue,
          enableEventLoop,
          enableLocking,
          enableNetworking,
          abortable),
      [rnRuntimeStatus = sourceProxy->getRNRuntimeStatus()](WorkletRuntime *workletRuntime) {
        auto owner = std::unique_ptr<WorkletRuntime>(workletRuntime);
        if (!rnRuntimeStatus->isDead()) {
          deleteOnNewThread(std::move(owner));
        }
      });
  const auto targetProxy = JSIWorkletsModuleProxy::createForNewRuntime(sourceProxy, runtimeId);

  workletRuntime->init(targetProxy);

#ifndef NDEBUG
  try {
    withRuntimeReadyPaused([&] { loadModuleUpdates(workletRuntime); });
  } catch (const jsi::JSError &error) {
    throw std::runtime_error(
        "[Worklets] Failed to apply the module updates on the " + workletRuntime->getRuntimeName() +
        " Runtime. Reload the app to clear the saved updates. Reason: " + error.getMessage());
  }
#endif // NDEBUG

  if (initializer) {
    try {
      workletRuntime->runSyncAndDiscard(initializer);
    } catch (const jsi::JSError &error) {
      throw std::runtime_error(error.getMessage());
    }
  }

  onRuntimeReady(runtimeId, workletRuntime);

  return workletRuntime;
}

#ifndef NDEBUG
void RuntimeManager::forwardModuleUpdate(const std::string &code, const std::string &sourceUrl) {
  std::unique_lock runtimeReadyLock(runtimeReadyMutex_);

  moduleUpdates_.push_back(ModuleUpdate{.sourceUrl = sourceUrl, .code = code});

  std::string failures;
  for (const auto &runtime : getAllRuntimes()) {
    if (runtime->isLockingEnabled()) {
      try {
        evaluateModuleUpdate(runtime, code, sourceUrl);
      } catch (const jsi::JSError &error) {
        failures += "\n" + runtime->getRuntimeName() + " Runtime: " + error.getMessage();
      }
    }
  }
  if (!failures.empty()) {
    throw std::runtime_error("[Worklets] Failed to apply the module update of " + sourceUrl + "." + failures);
  }
}

void RuntimeManager::loadModuleUpdates(const std::shared_ptr<WorkletRuntime> &workletRuntime) {
  for (const auto &update : moduleUpdates_) {
    evaluateModuleUpdate(workletRuntime, update.code, update.sourceUrl);
  }
}
#endif // NDEBUG

std::shared_ptr<WorkletRuntime> RuntimeManager::createUninitializedUIRuntime(
    const std::shared_ptr<AsyncQueue> &uiAsyncQueue) {
  const auto uiRuntime = std::make_shared<WorkletRuntime>(
      RuntimeData::uiRuntimeId,
      weak_from_this(),
      RuntimeData::RuntimeKind::UI,
      RuntimeData::uiRuntimeName,
      uiAsyncQueue,
      /*enableEventLoop*/ false);

  onRuntimeReady(RuntimeData::uiRuntimeId, uiRuntime);

  return uiRuntime;
}

uint64_t RuntimeManager::getNextRuntimeId() {
  return nextRuntimeId_.fetch_add(1, std::memory_order_relaxed);
}

void RuntimeManager::onRuntimeCreated(RuntimeData::RuntimeId runtimeId) {
  std::unique_lock lock(weakRuntimesMutex_);
  weakRuntimes_.try_emplace(runtimeId);
}

void RuntimeManager::onRuntimeAborted(RuntimeData::RuntimeId runtimeId, const std::string &name) {
  std::unique_lock lock(weakRuntimesMutex_);
  abortedRuntimeNames_.emplace(runtimeId, name);
}

void RuntimeManager::onRuntimeDestroyed(RuntimeData::RuntimeId runtimeId) {
  std::unique_lock lock(weakRuntimesMutex_);
  weakRuntimes_.erase(runtimeId);
}

void RuntimeManager::onRuntimeReady(const uint64_t runtimeId, const std::shared_ptr<WorkletRuntime> &workletRuntime) {
  std::unique_lock runtimeReadyLock(runtimeReadyMutex_);
  std::unique_lock lock(weakRuntimesMutex_);
  const auto it = weakRuntimes_.find(runtimeId);
  react_native_assert(it != weakRuntimes_.end() && "[Worklets] onRuntimeReady called before onRuntimeCreated.");
  if (it != weakRuntimes_.end()) {
    it->second = workletRuntime;
  }
}

} // namespace worklets
