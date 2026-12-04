#ifndef NDEBUG

#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/SharedItems/Serializable/SerializableString.h>
#include <worklets/WorkletRuntime/LazyBundlePropagation.h>

#include <memory>
#include <mutex>
#include <string>
#include <utility>

namespace worklets {

LazyBundlePropagation::LazyBundlePropagation(std::shared_ptr<SerializableRemoteFunction> onEvaluated)
    : onEvaluated_(std::move(onEvaluated)) {}

LazyBundlePropagation::~LazyBundlePropagation() {
  try {
    std::lock_guard lock(mutex_);
    onEvaluated_->resolveOrRejectPromise(
        failures_.empty() ? Serializable::undefined() : std::make_shared<SerializableString>(failures_));
  } catch (...) {
    return;
  }
}

void LazyBundlePropagation::addFailure(const std::string &runtimeName, const std::string &message) {
  std::lock_guard lock(mutex_);
  if (!failures_.empty()) {
    failures_ += "; ";
  }
  failures_ += "on the " + runtimeName + " Runtime: " + message;
}

} // namespace worklets

#endif // NDEBUG
