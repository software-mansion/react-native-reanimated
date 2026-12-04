#pragma once

#include <jsi/jsi.h>
#include <worklets/WorkletRuntime/RuntimeData.h>

#include <memory>
#include <string>
#include <vector>

namespace worklets {

using namespace facebook;

class WorkletRuntime;

class WorkletRuntimeHandle : public jsi::HostObject {
 public:
  explicit WorkletRuntimeHandle(const std::shared_ptr<WorkletRuntime> &workletRuntime);

  jsi::Value get(jsi::Runtime &rt, const jsi::PropNameID &propName) override;

  std::vector<jsi::PropNameID> getPropertyNames(jsi::Runtime &rt) override;

  [[nodiscard]] std::shared_ptr<WorkletRuntime> getRuntime() const {
    return weakRuntime_.lock();
  }

  [[nodiscard]] const std::string &getRuntimeName() const noexcept {
    return name_;
  }

 private:
  friend class WorkletRuntime;

  const RuntimeData::RuntimeId runtimeId_;
  const std::string name_;
  const std::weak_ptr<WorkletRuntime> weakRuntime_;
  std::shared_ptr<WorkletRuntime> strongRuntime_;
};

} // namespace worklets
