#pragma once

#include <jsi/jsi.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/SharedItems/Serializable/SerializableWorklet.h>
#include <worklets/WorkletRuntime/RuntimeIdentity.h>
#include <worklets/WorkletRuntime/WorkletRuntime.h>

#include <memory>

namespace worklets {

class Shareable : public Serializable, public std::enable_shared_from_this<Shareable> {
 public:
  static jsi::Function getShareableHostUnpacker(jsi::Runtime &rt);
  static jsi::Function getShareableGuestUnpacker(jsi::Runtime &rt);

  Shareable(
      const std::shared_ptr<WorkletRuntime> &hostRuntime,
      RuntimeIdentity hostIdentity,
      const std::shared_ptr<Serializable> &initial,
      const bool initSynchronously,
      const std::shared_ptr<SerializableWorklet> &decorateHost,
      const std::shared_ptr<SerializableWorklet> &decorateGuest);

  ~Shareable() override;

  jsi::Value toJSValue(jsi::Runtime &rt) override;

 private:
  bool isHostRuntime(jsi::Runtime &rt) const;
  jsi::Value hostJSValue(jsi::Runtime &rt);
  jsi::Value guestJSValue(jsi::Runtime &rt);
  void initHostValue(jsi::Runtime &rt);

  const RuntimeIdentity hostIdentity_;
  std::shared_ptr<Serializable> initial_;
  const bool initSynchronously_;
  std::mutex initializationMutex_;
  std::unique_ptr<jsi::Value> hostValue_;
  std::shared_ptr<SerializableWorklet> decorateHost_;
  const std::shared_ptr<SerializableWorklet> decorateGuest_;
};

} // namespace worklets
