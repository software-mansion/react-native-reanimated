#pragma once

#include <jsi/jsi.h>
#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/Tools/JSScheduler.h>
#include <worklets/WorkletRuntime/RuntimeData.h>
#include <worklets/WorkletRuntime/RuntimeIdentity.h>

#include <atomic>
#include <memory>
#include <string>
#include <utility>

namespace worklets {

class SerializableRemoteFunction : public Serializable,
                                   public std::enable_shared_from_this<SerializableRemoteFunction> {
 public:
  SerializableRemoteFunction(
      const std::string &name,
      facebook::jsi::Function &&function,
      RuntimeIdentity hostIdentity,
      const std::shared_ptr<JSScheduler> &jsScheduler = nullptr)
      : Serializable(ValueType::RemoteFunctionType),
        hostIdentity_(std::move(hostIdentity)),
        function_(std::make_unique<facebook::jsi::Value>(std::move(function))),
        name_(name),
        jsScheduler_(jsScheduler) {
    react_native_assert(
        hostIdentity_.isMainRuntime() == (jsScheduler_ != nullptr) &&
        "[Worklets] A Remote Function needs a JSScheduler if and only if it is hosted on the Main Runtime.");
  }

  ~SerializableRemoteFunction() override;

  SerializableRemoteFunction(const SerializableRemoteFunction &) = delete;
  SerializableRemoteFunction &operator=(const SerializableRemoteFunction &) = delete;

  void resolveOrRejectPromise(const std::shared_ptr<Serializable> &resolveValue);

  facebook::jsi::Value toJSValue(facebook::jsi::Runtime &rt) override;

  [[nodiscard]] bool isHostedOnMainRuntime() const noexcept {
    return hostIdentity_.isMainRuntime();
  }

  [[nodiscard]] RuntimeData::RuntimeId getHostRuntimeId() const noexcept {
    return hostIdentity_.getRuntimeId();
  }

  [[nodiscard]] bool isSettled() const noexcept {
    return settled_;
  }

 private:
  std::atomic_bool settled_{false};
  const RuntimeIdentity hostIdentity_;
  std::unique_ptr<facebook::jsi::Value> function_;
  const std::string name_;
  const std::shared_ptr<JSScheduler> jsScheduler_;
};

class PromiseDropGuard {
 public:
  PromiseDropGuard(
      std::shared_ptr<SerializableRemoteFunction> resolve,
      std::shared_ptr<SerializableRemoteFunction> reject)
      : resolve_(std::move(resolve)), reject_(std::move(reject)) {}

  ~PromiseDropGuard();

  PromiseDropGuard(const PromiseDropGuard &) = delete;
  PromiseDropGuard &operator=(const PromiseDropGuard &) = delete;

 private:
  const std::shared_ptr<SerializableRemoteFunction> resolve_;
  const std::shared_ptr<SerializableRemoteFunction> reject_;
};

facebook::jsi::Value createSerializableRemoteFunction(
    facebook::jsi::Runtime &hostRuntime,
    const std::string &name,
    facebook::jsi::Function &&function,
    const RuntimeIdentity &hostIdentity,
    const std::shared_ptr<JSScheduler> &jsScheduler = nullptr);

} // namespace worklets
