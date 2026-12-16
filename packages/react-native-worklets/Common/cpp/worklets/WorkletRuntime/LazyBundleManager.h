#pragma once

#ifndef NDEBUG

#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace worklets {

class WorkletRuntime;
class SerializableRemoteFunction;

class LazyBundleManager {
 public:
  struct LazyBundle {
    uint64_t sequence;
    std::string bundlePathAndQuery;
    std::shared_ptr<const std::string> body;
  };

  LazyBundle store(const std::string &bundlePathAndQuery, std::string &&body);

  [[nodiscard]] std::vector<LazyBundle> getBundlesAfter(uint64_t afterSequence) const;

  uint64_t loadBundlesAfter(const std::shared_ptr<WorkletRuntime> &workletRuntime, uint64_t afterSequence) const;

  static uint64_t evaluate(
      const std::shared_ptr<WorkletRuntime> &workletRuntime,
      const std::vector<LazyBundle> &lazyBundles,
      uint64_t afterSequence);

  static void scheduleCatchUp(
      const std::shared_ptr<WorkletRuntime> &workletRuntime,
      const std::vector<LazyBundle> &lazyBundles);

  static void scheduleEvaluation(
      const std::vector<std::shared_ptr<WorkletRuntime>> &workletRuntimes,
      const LazyBundle &lazyBundle,
      const std::shared_ptr<SerializableRemoteFunction> &onEvaluated);

 private:
  mutable std::mutex mutex_;
  std::vector<LazyBundle> bundles_;
  uint64_t nextSequence_{1};
};

} // namespace worklets

#endif // NDEBUG
