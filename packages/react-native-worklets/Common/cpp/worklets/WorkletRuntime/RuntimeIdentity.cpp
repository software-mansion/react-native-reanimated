#include <worklets/WorkletRuntime/RuntimeIdentity.h>

#include <memory>

namespace worklets {

namespace {

constexpr facebook::jsi::UUID mainRuntimeIdentityUUID{0x1f6a2d94, 0x3c8b, 0x4e05, 0xb7a1, 0x6d24c9e83f52};

} // namespace

const RuntimeIdentity *findRuntimeIdentity(facebook::jsi::Runtime &rt) {
  if (const auto *provider = facebook::jsi::castInterface<IRuntimeIdentityProvider>(&rt)) [[likely]] {
    return &provider->getRuntimeIdentity();
  }
  return static_cast<const RuntimeIdentity *>(rt.getRuntimeData(mainRuntimeIdentityUUID).get());
}

void setMainRuntimeIdentity(
    facebook::jsi::Runtime &mainRuntime,
    const std::shared_ptr<MainRuntimeStatus> &mainRuntimeStatus) {
  mainRuntime.setRuntimeData(
      mainRuntimeIdentityUUID, std::make_shared<RuntimeIdentity>(RuntimeIdentity::forMainRuntime(mainRuntimeStatus)));
}

} // namespace worklets
