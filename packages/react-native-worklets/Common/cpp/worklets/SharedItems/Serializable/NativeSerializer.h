#pragma once

#include <jsi/jsi.h>
#include <worklets/Tools/JSScheduler.h>
#include <worklets/WorkletRuntime/RuntimeIdentity.h>

#include <memory>

namespace worklets {

[[nodiscard]]
facebook::jsi::Value makeSerializableNative(
    facebook::jsi::Runtime &rt,
    const facebook::jsi::Value &value,
    bool shouldPersistRemote,
    const facebook::jsi::Value &mappingEntries,
    const facebook::jsi::Value &remoteFunctionBearingFlag,
    const facebook::jsi::Value &fallbackSerializer,
    const facebook::jsi::Value &onRemoteFunction,
    bool isDev,
    bool isBundleModeEnabled,
    const RuntimeIdentity &hostIdentity,
    const std::shared_ptr<JSScheduler> &jsScheduler);

} // namespace worklets
