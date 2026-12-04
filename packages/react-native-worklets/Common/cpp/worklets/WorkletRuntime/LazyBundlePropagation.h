#pragma once

#ifndef NDEBUG

#include <worklets/SharedItems/Serializable/SerializableRemoteFunction.h>

#include <memory>
#include <mutex>
#include <string>

namespace worklets {

class LazyBundlePropagation {
 public:
  explicit LazyBundlePropagation(std::shared_ptr<SerializableRemoteFunction> onEvaluated);

  ~LazyBundlePropagation();

  LazyBundlePropagation(const LazyBundlePropagation &) = delete;
  LazyBundlePropagation &operator=(const LazyBundlePropagation &) = delete;

  void addFailure(const std::string &runtimeName, const std::string &message);

 private:
  const std::shared_ptr<SerializableRemoteFunction> onEvaluated_;
  std::mutex mutex_;
  std::string failures_;
};

} // namespace worklets

#endif // NDEBUG
