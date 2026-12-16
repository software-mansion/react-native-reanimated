#ifndef NDEBUG

#include <worklets/SharedItems/Serializable/SerializableRemoteFunction.h>
#include <worklets/WorkletRuntime/LazyBundleManager.h>
#include <worklets/WorkletRuntime/LazyBundlePropagation.h>
#include <worklets/WorkletRuntime/WorkletRuntime.h>

#include <algorithm>
#include <exception>
#include <iterator>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace worklets {

namespace {

void evaluateLazyBundle(jsi::Runtime &rt, const std::string &bundlePathAndQuery, const std::string &body) {
  const auto evaluate = rt.global().getProperty(rt, "__workletsEvaluateLazyBundle");
  if (!evaluate.isObject()) {
    return;
  }
  evaluate.asObject(rt).asFunction(rt).call(
      rt, jsi::String::createFromUtf8(rt, bundlePathAndQuery), jsi::String::createFromUtf8(rt, body));
}

bool receivesLaterBundles(const WorkletRuntime &workletRuntime) {
  return workletRuntime.hasQueue() && workletRuntime.isLockingEnabled();
}

} // namespace

LazyBundleManager::LazyBundle LazyBundleManager::store(const std::string &bundlePathAndQuery, std::string &&body) {
  std::lock_guard lock(mutex_);
  std::erase_if(
      bundles_, [&](const LazyBundle &lazyBundle) { return lazyBundle.bundlePathAndQuery == bundlePathAndQuery; });
  auto lazyBundle = LazyBundle{
      .sequence = nextSequence_++,
      .bundlePathAndQuery = bundlePathAndQuery,
      .body = std::make_shared<const std::string>(std::move(body))};
  bundles_.push_back(lazyBundle);
  return lazyBundle;
}

std::vector<LazyBundleManager::LazyBundle> LazyBundleManager::getBundlesAfter(uint64_t afterSequence) const {
  std::lock_guard lock(mutex_);
  std::vector<LazyBundle> lazyBundles;
  std::ranges::copy_if(bundles_, std::back_inserter(lazyBundles), [afterSequence](const LazyBundle &lazyBundle) {
    return lazyBundle.sequence > afterSequence;
  });
  return lazyBundles;
}

uint64_t LazyBundleManager::loadBundlesAfter(
    const std::shared_ptr<WorkletRuntime> &workletRuntime,
    uint64_t afterSequence) const {
  return evaluate(workletRuntime, getBundlesAfter(afterSequence), afterSequence);
}

uint64_t LazyBundleManager::evaluate(
    const std::shared_ptr<WorkletRuntime> &workletRuntime,
    const std::vector<LazyBundle> &lazyBundles,
    uint64_t afterSequence) {
  uint64_t loadedSequence = afterSequence;
  try {
    for (const auto &lazyBundle : lazyBundles) {
      workletRuntime->runSync([&lazyBundle](jsi::Runtime &rt) -> void {
        evaluateLazyBundle(rt, lazyBundle.bundlePathAndQuery, *lazyBundle.body);
      });
      loadedSequence = std::max(loadedSequence, lazyBundle.sequence);
    }
  } catch (const jsi::JSError &error) {
    throw std::runtime_error(
        "[Worklets] Failed to evaluate the lazy chunks on the " + workletRuntime->getRuntimeName() +
        " Runtime. Reason: " + error.getMessage());
  }
  return loadedSequence;
}

void LazyBundleManager::scheduleCatchUp(
    const std::shared_ptr<WorkletRuntime> &workletRuntime,
    const std::vector<LazyBundle> &lazyBundles) {
  if (!receivesLaterBundles(*workletRuntime)) {
    return;
  }
  for (const auto &lazyBundle : lazyBundles) {
    workletRuntime->schedule(
        [lazyBundle](jsi::Runtime &rt) { evaluateLazyBundle(rt, lazyBundle.bundlePathAndQuery, *lazyBundle.body); });
  }
}

void LazyBundleManager::scheduleEvaluation(
    const std::vector<std::shared_ptr<WorkletRuntime>> &workletRuntimes,
    const LazyBundle &lazyBundle,
    const std::shared_ptr<SerializableRemoteFunction> &onEvaluated) {
  const auto propagation = std::make_shared<LazyBundlePropagation>(onEvaluated);
  for (const auto &workletRuntime : workletRuntimes) {
    if (!receivesLaterBundles(*workletRuntime)) {
      continue;
    }
    workletRuntime->schedule(
        [propagation, lazyBundle, runtimeName = workletRuntime->getRuntimeName()](jsi::Runtime &rt) {
          try {
            evaluateLazyBundle(rt, lazyBundle.bundlePathAndQuery, *lazyBundle.body);
          } catch (const jsi::JSError &error) {
            propagation->addFailure(runtimeName, error.getMessage());
          } catch (const std::exception &error) {
            propagation->addFailure(runtimeName, error.what());
          }
        });
  }
}

} // namespace worklets

#endif // NDEBUG
