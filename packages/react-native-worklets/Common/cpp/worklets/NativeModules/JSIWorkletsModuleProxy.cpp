#include <jsi/jsi.h>
#include <worklets/Compat/Holders.h>
#include <worklets/Compat/ReactNativeDebug.h>
#include <worklets/Compat/StableApi.h>
#include <worklets/NativeModules/JSIWorkletsModuleProxy.h>
#include <worklets/SharedItems/Serializable/CustomSerializable.h>
#include <worklets/SharedItems/Serializable/NativeSerializer.h>
#include <worklets/SharedItems/Serializable/Serializable.h>
#include <worklets/SharedItems/Serializable/SerializableArray.h>
#include <worklets/SharedItems/Serializable/SerializableArrayBuffer.h>
#include <worklets/SharedItems/Serializable/SerializableBigInt.h>
#include <worklets/SharedItems/Serializable/SerializableError.h>
#include <worklets/SharedItems/Serializable/SerializableHostFunction.h>
#include <worklets/SharedItems/Serializable/SerializableHostObject.h>
#include <worklets/SharedItems/Serializable/SerializableImport.h>
#include <worklets/SharedItems/Serializable/SerializableMap.h>
#include <worklets/SharedItems/Serializable/SerializableObject.h>
#include <worklets/SharedItems/Serializable/SerializableRegExp.h>
#include <worklets/SharedItems/Serializable/SerializableRemoteFunction.h>
#include <worklets/SharedItems/Serializable/SerializableScalar.h>
#include <worklets/SharedItems/Serializable/SerializableSet.h>
#include <worklets/SharedItems/Serializable/SerializableString.h>
#include <worklets/SharedItems/Serializable/SerializableTurboModuleLike.h>
#include <worklets/SharedItems/Serializable/SerializableWorklet.h>
#include <worklets/SharedItems/Shareable.h>
#include <worklets/SharedItems/Synchronizable.h>
#include <worklets/SharedItems/SynchronizableDynamic.h>
#include <worklets/SharedItems/SynchronizableFixed.h>
#include <worklets/Tools/FeatureFlags.h>
#include <worklets/Tools/JSLogger.h>
#include <worklets/Tools/WorkletsJSIUtils.h>
#include <worklets/WorkletRuntime/BundleModeConfig.h>
#include <worklets/WorkletRuntime/RuntimeData.h>
#include <worklets/WorkletRuntime/WorkletRuntimeHandle.h>

#include <cmath>
#include <concepts>
#include <limits>
#include <memory>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <type_traits>
#include <utility>
#include <variant>
#include <vector>

using namespace facebook;

namespace worklets {

namespace {

template <typename TCall>
  requires std::is_invocable_r_v<std::shared_ptr<Serializable>, TCall>
std::shared_ptr<Serializable>
invokeWithErrorRedirect(jsi::Runtime &callerRuntime, const WorkletRuntime &workletRuntime, TCall &&call) {
  if (&callerRuntime == &workletRuntime.getJSIRuntime()) {
    return std::forward<TCall>(call)();
  }
  try {
    return std::forward<TCall>(call)();
  } catch (const jsi::JSError &error) {
    jsi::Value callerErrorValue(callerRuntime, jsi::JSError(callerRuntime, error.getMessage()).value());
    if (callerErrorValue.isObject()) {
      callerErrorValue.asObject(callerRuntime).setProperty(callerRuntime, "stack", error.getStack());
    }
    throw jsi::JSError(callerRuntime, std::move(callerErrorValue));
  }
}

std::shared_ptr<Serializable> runSerializableWorkletSync(
    const std::shared_ptr<WorkletRuntime> &workletRuntime,
    const std::shared_ptr<SerializableWorklet> &serializableWorklet,
    const std::shared_ptr<SerializableArray> &serializableArguments
#ifndef NDEBUG
    ,
    const std::optional<std::string> &scheduleStack
#endif // NDEBUG
) {
#ifndef NDEBUG
  return serializableArguments ? workletRuntime->runSyncWithStackAndDrainMicrotasksSerializedWithArguments(
                                     serializableWorklet, serializableArguments, scheduleStack)
                               : workletRuntime->runSyncWithStackAndDrainMicrotasks<std::shared_ptr<Serializable>>(
                                     serializableWorklet, scheduleStack);
#else
  return serializableArguments
      ? workletRuntime->runSyncAndDrainMicrotasksSerializedWithArguments(serializableWorklet, serializableArguments)
      : workletRuntime->runSyncAndDrainMicrotasksSerialized(serializableWorklet);
#endif // NDEBUG
}

template <typename TCall>
void callOnRN(
    [[maybe_unused]] const std::shared_ptr<JSScheduler> &jsScheduler,
    [[maybe_unused]] jsi::Runtime &rnRuntime,
    [[maybe_unused]] const std::optional<std::string> &scheduleStack,
    TCall &&call) {
#ifndef NDEBUG
  try {
    call();
  } catch (jsi::JSError &error) {
    JSLogger::handleJSError(jsScheduler, rnRuntime, RuntimeData::rnRuntimeName, error, scheduleStack);
  }
#else
  call();
#endif // NDEBUG
}

void dropSerializableWorklet(
    jsi::Runtime &rt,
    [[maybe_unused]] const std::string &runtimeName,
    const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &reject) {
#ifndef NDEBUG
  rt.global()
      .getPropertyAsObject(rt, "console")
      .getPropertyAsFunction(rt, "warn")
      .call(rt, "[Worklets] Dropped work scheduled on the aborted Worklet Runtime \"" + runtimeName + "\".");
#endif // NDEBUG
  if (reject.hasValue()) {
    throw jsi::JSError(rt, "[Worklets] The Worklet Runtime was aborted or destroyed before the worklet finished.");
  }
}

void scheduleSerializableWorklet(
    jsi::Runtime &rt,
    const std::shared_ptr<WorkletRuntime> &workletRuntime,
    std::shared_ptr<SerializableWorklet> worklet,
    std::shared_ptr<SerializableArray> serializableArguments,
    const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &resolve,
    const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &reject,
    [[maybe_unused]] const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) {
  if (workletRuntime->isAborted() && &rt != &workletRuntime->getJSIRuntime()) [[unlikely]] {
    dropSerializableWorklet(rt, workletRuntime->getRuntimeName(), reject);
    return;
  }
  std::shared_ptr<void> dropGuard;
  if (workletRuntime->isAbortable() && reject.hasValue()) {
    dropGuard = std::make_shared<PromiseDropGuard>(resolve.value(rt), reject.value(rt));
  }
#ifndef NDEBUG
  auto scheduleStack = scheduleStackArgument.toOptional(rt);
  if (serializableArguments) {
    workletRuntime->scheduleWithStack(
        std::move(worklet), std::move(serializableArguments), std::move(scheduleStack), std::move(dropGuard));
  } else {
    workletRuntime->scheduleWithStack(std::move(worklet), std::move(scheduleStack), std::move(dropGuard));
  }
#else
  if (serializableArguments) {
    workletRuntime->schedule(std::move(worklet), std::move(serializableArguments), std::move(dropGuard));
  } else {
    workletRuntime->schedule(std::move(worklet), std::move(dropGuard));
  }
#endif // NDEBUG
}

} // namespace

jsi::Object JSIWorkletsModuleProxy::toOptimizedObject(jsi::Runtime &rt) const {
  auto obj = jsi::Object(rt);
  jsi_utils::MethodRegistrar methods(rt, obj);

  methods.addMethod(
      "loadUnpackersWithCode",
      [unpackerLoader = unpackerLoader_](
          std::string &&valueUnpackerCode,
          std::string &&valueUnpackerLocation,
          std::string &&valueUnpackerSourceMap,
          std::string &&synchronizableUnpackerCode,
          std::string &&synchronizableUnpackerLocation,
          std::string &&synchronizableUnpackerSourceMap,
          std::string &&customSerializableUnpackerCode,
          std::string &&customSerializableUnpackerLocation,
          std::string &&customSerializableUnpackerSourceMap,
          std::string &&shareableHostUnpackerCode,
          std::string &&shareableHostUnpackerLocation,
          std::string &&shareableHostUnpackerSourceMap,
          std::string &&shareableGuestUnpackerCode,
          std::string &&shareableGuestUnpackerLocation,
          std::string &&shareableGuestUnpackerSourceMap,
          std::string &&remoteFunctionUnpackerCode,
          std::string &&remoteFunctionUnpackerLocation,
          std::string &&remoteFunctionUnpackerSourceMap,
          bool isDev) {
        unpackerLoader->loadCodeUnpackers(
            {
                CodeUnpacker{
                    .code = std::move(valueUnpackerCode),
                    .location = std::move(valueUnpackerLocation),
                    .sourceMap = std::move(valueUnpackerSourceMap)},
                CodeUnpacker{
                    .code = std::move(synchronizableUnpackerCode),
                    .location = std::move(synchronizableUnpackerLocation),
                    .sourceMap = std::move(synchronizableUnpackerSourceMap)},
                CodeUnpacker{
                    .code = std::move(customSerializableUnpackerCode),
                    .location = std::move(customSerializableUnpackerLocation),
                    .sourceMap = std::move(customSerializableUnpackerSourceMap)},
                CodeUnpacker{
                    .code = std::move(shareableHostUnpackerCode),
                    .location = std::move(shareableHostUnpackerLocation),
                    .sourceMap = std::move(shareableHostUnpackerSourceMap)},
                CodeUnpacker{
                    .code = std::move(shareableGuestUnpackerCode),
                    .location = std::move(shareableGuestUnpackerLocation),
                    .sourceMap = std::move(shareableGuestUnpackerSourceMap)},
                CodeUnpacker{
                    .code = std::move(remoteFunctionUnpackerCode),
                    .location = std::move(remoteFunctionUnpackerLocation),
                    .sourceMap = std::move(remoteFunctionUnpackerSourceMap)},
            },
            isDev);
      });

  methods.addMethod(
      "loadUnpackersWithBytecode",
      [unpackerLoader = unpackerLoader_](
          jsi::Runtime &rt,
          const jsi::ArrayBuffer &valueUnpackerBytecode,
          const jsi::ArrayBuffer &synchronizableUnpackerBytecode,
          const jsi::ArrayBuffer &customSerializableUnpackerBytecode,
          const jsi::ArrayBuffer &shareableHostUnpackerBytecode,
          const jsi::ArrayBuffer &shareableGuestUnpackerBytecode,
          const jsi::ArrayBuffer &remoteFunctionUnpackerBytecode) {
        const auto bytecode = [&](const jsi::ArrayBuffer &buffer) {
          return std::vector<uint8_t>(buffer.data(rt), buffer.data(rt) + buffer.size(rt));
        };
        unpackerLoader->loadBytecodeUnpackers({
            BytecodeUnpacker{.bytecode = bytecode(valueUnpackerBytecode)},
            BytecodeUnpacker{.bytecode = bytecode(synchronizableUnpackerBytecode)},
            BytecodeUnpacker{.bytecode = bytecode(customSerializableUnpackerBytecode)},
            BytecodeUnpacker{.bytecode = bytecode(shareableHostUnpackerBytecode)},
            BytecodeUnpacker{.bytecode = bytecode(shareableGuestUnpackerBytecode)},
            BytecodeUnpacker{.bytecode = bytecode(remoteFunctionUnpackerBytecode)},
        });
      });

  methods.addMethod("createSerializableBigInt", [](jsi::Runtime &rt, const jsi::BigInt &bigInt) {
    return makeSerializableBigInt(rt, bigInt);
  });

  methods.addMethod(
      "createSerializableBoolean", [](jsi::Runtime &rt, bool value) { return makeSerializableBoolean(rt, value); });

  methods.addMethod("createSerializableImport", [](jsi::Runtime &rt, double source, const jsi::String &imported) {
    return makeSerializableImport(rt, source, imported);
  });

  methods.addMethod("createSerializableNull", [](jsi::Runtime &rt) { return makeSerializableNull(rt); });

  methods.addMethod(
      "createSerializableNumber", [](jsi::Runtime &rt, double value) { return makeSerializableNumber(rt, value); });

  methods.addMethod("createSerializableString", [](jsi::Runtime &rt, const jsi::String &value) {
    return makeSerializableString(rt, value);
  });

  methods.addMethod("createSerializableUndefined", [](jsi::Runtime &rt) { return makeSerializableUndefined(rt); });

  methods.addMethod(
      "createSerializableHostObject", [](jsi::Runtime &rt, const std::shared_ptr<jsi::HostObject> &hostObject) {
        return makeSerializableHostObject(rt, hostObject);
      });

  methods.addMethod(
      "createSerializableArray",
      [](jsi::Runtime &rt, const jsi::Array &array, const jsi_utils::DefaultArgument<bool, false> &shouldRetainRemote) {
        return makeSerializableArray(rt, array, shouldRetainRemote.value());
      });

  methods.addMethod("createSerializableArrayBuffer", [](jsi::Runtime &rt, const jsi::ArrayBuffer &buffer) {
    return makeSerializableArrayBuffer(rt, buffer);
  });

  methods.addMethod(
      "createSerializableNonWorkletFunction",
      [jsScheduler = jsScheduler_,
       hostIdentity = hostRuntimeId_ == RuntimeData::rnRuntimeId
           ? RuntimeIdentity::forRNRuntime(rnRuntimeStatus_)
           : RuntimeIdentity::forWorkletRuntime(runtimeManager_, hostRuntimeId_)](
          jsi::Runtime &rt,
          jsi::Function fun,
          const jsi_utils::DefaultArgument<std::string, jsi_utils::FixedString("")> &functionName) {
        const auto &name = functionName.value();
        if (fun.isHostFunction(rt)) {
          return makeSerializableHostFunction(
              rt, fun.getHostFunction(rt), name, fun.getProperty(rt, "length").getNumber());
        }
        return makeSerializableRemoteFunction(
            rt, name, std::move(fun), hostIdentity, hostIdentity.isRNRuntime() ? jsScheduler : nullptr);
      });

  methods.addMethod(
      "createSerializableTurboModuleLike",
      [](jsi::Runtime &rt, const jsi::Object &props, const std::shared_ptr<jsi::HostObject> &proto) {
        return makeSerializableTurboModuleLike(rt, props, proto);
      });

  methods.addMethod(
      "createSerializableObject",
      [](jsi::Runtime &rt, jsi::Object object, bool shouldRetainRemote, const jsi::Value &nativeStateSource) {
        return makeSerializableObject(rt, std::move(object), shouldRetainRemote, nativeStateSource);
      });

  methods.addMethod("createSerializableMap", [](jsi::Runtime &rt, const jsi::Array &keys, const jsi::Array &values) {
    return makeSerializableMap(rt, keys, values);
  });

  methods.addMethod("createSerializableSet", [](jsi::Runtime &rt, const jsi::Array &values) {
    return makeSerializableSet(rt, values);
  });

  methods.addMethod(
      "createSerializableError",
      [](jsi::Runtime &rt,
         const std::string &name,
         const std::string &message,
         const jsi_utils::OptionalArgument<std::string> &stack) {
        return makeSerializableError(rt, name, message, stack.toOptional(rt));
      });

  methods.addMethod(
      "createSerializableRegExp", [](jsi::Runtime &rt, const std::string &pattern, const std::string &flags) {
        return makeSerializableRegExp(rt, pattern, flags);
      });

  methods.addMethod(
      "createSerializableArrayBufferView",
      [](jsi::Runtime &rt,
         const std::string &typeName,
         const jsi::ArrayBuffer &buffer,
         size_t byteOffset,
         size_t length) {
        return makeSerializableArrayBuffer(rt, buffer, ArrayBufferMetadata{typeName, byteOffset, length});
      });

  methods.addMethod(
      "createSerializableWorklet",
      [](jsi::Runtime &rt,
         double workletHash,
         const jsi_utils::DefaultArgument<std::shared_ptr<Serializable>, nullptr> &closure,
         const jsi_utils::DefaultArgument<std::shared_ptr<Serializable>, nullptr> &initData,
         bool shouldPersistRemote) {
        return makeSerializableWorklet(rt, workletHash, closure.value(), initData.value(), shouldPersistRemote);
      });

  methods.addMethod(
      "createSerializableNative",
      [jsScheduler = jsScheduler_,
       isBundleModeEnabled = bundleModeConfig_.enabled,
       hostIdentity = hostRuntimeId_ == RuntimeData::rnRuntimeId
           ? RuntimeIdentity::forRNRuntime(rnRuntimeStatus_)
           : RuntimeIdentity::forWorkletRuntime(runtimeManager_, hostRuntimeId_)](
          jsi::Runtime &rt,
          const jsi::Value &value,
          const jsi_utils::DefaultArgument<bool, false> &shouldPersistRemote,
          const jsi::Value &mappingEntries,
          const jsi::Value &serializableMappingFlag,
          const jsi::Value &remoteFunctionBearingFlag,
          const jsi::Value &cacheRemoteFunctionBearing,
          const jsi::Value &fallbackSerializer,
          const jsi::Value &onRemoteFunction) {
        return makeSerializableNative(
            rt,
            value,
            shouldPersistRemote.value(),
            mappingEntries,
            serializableMappingFlag,
            remoteFunctionBearingFlag,
            cacheRemoteFunctionBearing,
            fallbackSerializer,
            onRemoteFunction,
            isBundleModeEnabled,
            hostIdentity,
            hostIdentity.isRNRuntime() ? jsScheduler : nullptr);
      });

  methods.addMethod("makeWeakSerializableRef", [](jsi::Runtime &rt, const std::shared_ptr<Serializable> &serializable) {
    auto marker = jsi::Object(rt);
    marker.setNativeState(rt, std::make_shared<WeakSerializableJSRef>(serializable));
    // Deliberately no `__serializableRef`, so JS never takes a marker for a serializable. A marker that
    // reaches C++ as a value is rejected, because its native state is not a SerializableJSRef.
    return marker;
  });

  methods.addMethod(
      "derefWeakSerializableRef", [](jsi::Runtime &rt, const std::shared_ptr<WeakSerializableJSRef> &marker) {
        if (!marker) {
          return jsi::Value::undefined();
        }
        auto serializable = marker->lock();
        if (!serializable) {
          return jsi::Value::undefined();
        }
        return jsi::Value(SerializableJSRef::newNativeStateObject(rt, serializable));
      });

  methods.addMethod(
      "createCustomSerializable", [](jsi::Runtime &rt, const std::shared_ptr<Serializable> &data, int typeId) {
        return makeCustomSerializable(rt, data, typeId);
      });

  methods.addMethod(
      "registerCustomSerializable",
      [memoryManager = memoryManager_, runtimeManager = runtimeManager_](
          const std::shared_ptr<SerializableWorklet> &determine,
          const std::shared_ptr<SerializableWorklet> &pack,
          const std::shared_ptr<SerializableWorklet> &unpack,
          int typeId) {
        const SerializationData data{.determine = determine, .pack = pack, .unpack = unpack, .typeId = typeId};
        // Prevent registering new worklet runtimes while we are updating existing ones to prevent inconsistencies.
        std::string failures;
        runtimeManager->withRuntimeReadyPaused([&] {
          memoryManager->registerCustomSerializable(data);
          for (const auto &runtime : runtimeManager->getAllRuntimes()) {
            if (runtime->isLockingEnabled()) {
              try {
                memoryManager->loadCustomSerializable(runtime, data);
              } catch (const std::runtime_error &error) {
                failures += std::string("\n") + error.what();
              }
            }
          }
        });
        if (!failures.empty()) {
          throw std::runtime_error("[Worklets] Failed to register the custom serializable." + failures);
        }
      });

  methods.addMethod(
      "scheduleOnRN",
      [jsScheduler = jsScheduler_](
          jsi::Runtime &rt,
          const jsi::Function &fun,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &remoteArgs,
          [[maybe_unused]] const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) {
        const auto &serializableArgs = remoteArgs.value();

        const auto scheduleStack = scheduleStackArgument.toOptional(rt);

        if (!fun.getProperty(rt, "__remoteFunction").isUndefined()) [[likely]] {
          const auto remoteFunction = extractSerializableOrThrow<SerializableRemoteFunction>(rt, fun);
          jsScheduler->scheduleOnJS([jsScheduler, remoteFunction, serializableArgs, scheduleStack](
                                        jsi::Runtime &rnRuntime) {
            callOnRN(jsScheduler, rnRuntime, scheduleStack, [&]() {
              const auto unpackedFun = remoteFunction->toJSValue(rnRuntime).getObject(rnRuntime).getFunction(rnRuntime);
              if (serializableArgs == nullptr) {
                // fast path for remote function w/o arguments
                unpackedFun.call(rnRuntime);
              } else {
                const auto args = serializableArgs->getJSIValueArr(rnRuntime);
                unpackedFun.call(rnRuntime, args.data(), args.size());
              }
            });
          });
        } else if (fun.isHostFunction(rt)) {
          auto hostFun = fun.getHostFunction(rt);
          jsScheduler->scheduleOnJS(
              [jsScheduler, hostFun = std::move(hostFun), serializableArgs, scheduleStack](jsi::Runtime &rnRuntime) {
                callOnRN(jsScheduler, rnRuntime, scheduleStack, [&]() {
                  if (serializableArgs == nullptr) {
                    // fast path for host function w/o arguments
                    hostFun(rnRuntime, jsi::Value::undefined(), nullptr, 0);
                  } else {
                    const auto args = serializableArgs->getJSIValueArr(rnRuntime);
                    hostFun(rnRuntime, jsi::Value::undefined(), args.data(), args.size());
                  }
                });
              });
        } else {
          const auto fnName = fun.getProperty(rt, "name").getString(rt).utf8(rt);
          const auto nameInError = fnName.empty() ? "" : " (" + fnName + ")";
          throw std::runtime_error(
              "[Worklets] Locally defined function passed to scheduleOnRN" + nameInError +
              ". Only functions defined on the RN Runtime or host functions can be scheduled on the RN Runtime. Define the function on the RN Runtime and pass it as a reference. See https://docs.swmansion.com/react-native-worklets/docs/guides/troubleshooting#locally-defined-function-passed-to-scheduleonrn for more details.");
        }
      });

  methods.addMethod(
      "runOnRNSync",
      [jsScheduler = jsScheduler_](
          jsi::Runtime &rt,
          const jsi::Object &fun,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &remoteArgs,
          [[maybe_unused]] const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) -> jsi::Value {
#ifndef NDEBUG
        const auto scheduleStack = scheduleStackArgument.toOptional(rt);
#endif // NDEBUG
        const auto &serializableArgs = remoteArgs.value();
        std::shared_ptr<Serializable> serializableFun;
        std::optional<jsi::HostFunctionType> hostFun;
        if (!fun.getProperty(rt, "__remoteFunction").isUndefined()) [[likely]] {
          serializableFun = extractSerializableOrThrow<SerializableRemoteFunction>(rt, fun);
        } else if (fun.isFunction(rt) && fun.getFunction(rt).isHostFunction(rt)) {
          hostFun = fun.getFunction(rt).getHostFunction(rt);
        } else {
          serializableFun = extractSerializableOrThrow<SerializableWorklet>(
              rt,
              fun,
              "[Worklets] Locally defined function passed to runOnRNSync. Only worklets, functions defined on the RN Runtime and host functions can be run on the RN Runtime.");
        }

        std::shared_ptr<Serializable> serializedResult;
        std::optional<std::string> errorMessage;
        std::string errorStack;

        jsScheduler->runSyncOnJS([&](jsi::Runtime &rnRuntime) {
          try {
            const auto args =
                serializableArgs == nullptr ? std::vector<jsi::Value>{} : serializableArgs->getJSIValueArr(rnRuntime);
            const auto result = hostFun.has_value()
                ? (*hostFun)(rnRuntime, jsi::Value::undefined(), args.data(), args.size())
                : serializableFun->toJSValue(rnRuntime).getObject(rnRuntime).getFunction(rnRuntime).call(
                      rnRuntime, args.data(), args.size());
            serializedResult = result.isUndefined()
                ? nullptr
                : extractSerializableOrThrow(
                      rnRuntime,
                      rnRuntime.global().getPropertyAsFunction(rnRuntime, "__serializer").call(rnRuntime, result));
          } catch (const jsi::JSError &error) {
            errorMessage = error.getMessage();
#ifndef NDEBUG
            errorStack =
                JSLogger::joinStacks(error.getMessage(), error.getStack(), RuntimeData::rnRuntimeName, scheduleStack);
#else
            errorStack = error.getStack();
#endif // NDEBUG
          } catch (const std::exception &error) {
            errorMessage = error.what();
          }
        });

        if (errorMessage.has_value()) {
          jsi::Value errorValue(rt, jsi::JSError(rt, *errorMessage).value());
          if (errorValue.isObject()) {
            errorValue.asObject(rt).setProperty(rt, "stack", errorStack);
          }
          throw jsi::JSError(rt, std::move(errorValue));
        }
        if (serializedResult == nullptr) {
          return jsi::Value::undefined();
        }
        return serializedResult->toJSValue(rt);
      });

  methods.addMethod(
      "scheduleOnUI",
      [uiWorkletRuntime = uiWorkletRuntime_](
          [[maybe_unused]] jsi::Runtime &rt,
          std::shared_ptr<SerializableArray> worklets,
          std::shared_ptr<SerializableArray> arguments,
          [[maybe_unused]] const jsi_utils::OptionalArgument<jsi::Array> &scheduleStacksArgument) {
#ifndef NDEBUG
        std::vector<std::optional<std::string>> scheduleStacks;
        if (scheduleStacksArgument.hasValue()) {
          const auto stacksArray = scheduleStacksArgument.value(rt);
          scheduleStacks.resize(stacksArray.size(rt));
          for (size_t i = 0; i < scheduleStacks.size(); i++) {
            auto stackValue = stacksArray.getValueAtIndex(rt, i);
            if (stackValue.isString()) {
              scheduleStacks[i] = stackValue.getString(rt).utf8(rt);
            }
          }
        }
#endif // NDEBUG
        const auto strongUIWorkletRuntime = uiWorkletRuntime.lock();
        if (!strongUIWorkletRuntime) {
          return;
        }
#ifndef NDEBUG
        strongUIWorkletRuntime->scheduleWithStack(std::move(worklets), std::move(arguments), std::move(scheduleStacks));
#else
        strongUIWorkletRuntime->schedule(std::move(worklets), std::move(arguments));
#endif // NDEBUG
      });

  methods.addMethod(
      "runOnUISync",
      [uiWorkletRuntime = uiWorkletRuntime_](
          jsi::Runtime &rt,
          const std::shared_ptr<SerializableWorklet> &worklet,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &arguments,
          [[maybe_unused]] const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) -> jsi::Value {
        const auto strongUIWorkletRuntime = uiWorkletRuntime.lock();
        if (!strongUIWorkletRuntime) {
          return jsi::Value::undefined();
        }
#ifndef NDEBUG
        const auto scheduleStack = scheduleStackArgument.toOptional(rt);
#endif // NDEBUG
        auto serializedResult = invokeWithErrorRedirect(rt, *strongUIWorkletRuntime, [&]() {
#ifndef NDEBUG
          return runSerializableWorkletSync(strongUIWorkletRuntime, worklet, arguments.value(), scheduleStack);
#else
          return runSerializableWorkletSync(strongUIWorkletRuntime, worklet, arguments.value());
#endif // NDEBUG
        });
        return serializedResult->toJSValue(rt);
      });

  methods.addMethod(
      "runOnRuntimeSync",
      [](jsi::Runtime &rt,
         const std::shared_ptr<WorkletRuntimeHandle> &handle,
         const std::shared_ptr<SerializableWorklet> &worklet,
         const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &arguments,
         [[maybe_unused]] const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) {
        const auto workletRuntime = handle->getRuntime();
        if (!workletRuntime || (workletRuntime->isAborted() && &rt != &workletRuntime->getJSIRuntime())) [[unlikely]] {
          throw jsi::JSError(rt, "[Worklets] Cannot run work on an aborted Worklet Runtime.");
        }
#ifndef NDEBUG
        const auto scheduleStack = scheduleStackArgument.toOptional(rt);
#endif // NDEBUG
        auto serializedResult = invokeWithErrorRedirect(rt, *workletRuntime, [&]() {
#ifndef NDEBUG
          return runSerializableWorkletSync(workletRuntime, worklet, arguments.value(), scheduleStack);
#else
          return runSerializableWorkletSync(workletRuntime, worklet, arguments.value());
#endif // NDEBUG
        });
        return serializedResult->toJSValue(rt);
      });

  methods.addMethod(
      "runOnRuntimeSyncWithId",
      [runtimeManager = runtimeManager_](
          jsi::Runtime &rt,
          RuntimeData::RuntimeId runtimeId,
          const std::shared_ptr<SerializableWorklet> &worklet,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &arguments,
          [[maybe_unused]] const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) {
        const auto workletRuntime = runtimeManager->getRuntime(runtimeId);
        if (!workletRuntime && !runtimeManager->getAbortedRuntimeName(runtimeId)) {
          throw jsi::JSError(
              rt, "[Worklets] runOnRuntimeSyncWithId: no worklet runtime found for id " + std::to_string(runtimeId));
        }
        if (!workletRuntime || (workletRuntime->isAborted() && &rt != &workletRuntime->getJSIRuntime())) [[unlikely]] {
          throw jsi::JSError(rt, "[Worklets] Cannot run work on an aborted Worklet Runtime.");
        }
#ifndef NDEBUG
        const auto scheduleStack = scheduleStackArgument.toOptional(rt);
#endif // NDEBUG
        auto serializedResult = invokeWithErrorRedirect(rt, *workletRuntime, [&]() {
#ifndef NDEBUG
          return runSerializableWorkletSync(workletRuntime, worklet, arguments.value(), scheduleStack);
#else
          return runSerializableWorkletSync(workletRuntime, worklet, arguments.value());
#endif // NDEBUG
        });
        return serializedResult->toJSValue(rt);
      });

  methods.addMethod(
      "createWorkletRuntime",
      [sourceProxy = shared_from_this()](
          jsi::Runtime &rt,
          const std::string &name,
          const std::shared_ptr<SerializableWorklet> &initializer,
          bool useDefaultQueue,
          const jsi_utils::OptionalArgument<std::shared_ptr<AsyncQueue>> &customQueue,
          bool enableEventLoop,
          bool enableLocking,
          bool enableNetworking,
          bool abortable) {
        std::shared_ptr<AsyncQueue> asyncQueue;
        if (useDefaultQueue) {
          asyncQueue = std::make_shared<AsyncQueueImpl>(name + "_queue");
        } else if (customQueue.hasValue()) {
          asyncQueue = customQueue.value(rt);
        }

        if (enableEventLoop && !asyncQueue) {
          throw jsi::JSError(rt, "[Worklets] The Event Loop cannot be enabled on a runtime without a queue.");
        }

        const auto workletRuntime = sourceProxy->getRuntimeManager()->createWorkletRuntime(
            sourceProxy, name, initializer, asyncQueue, enableEventLoop, enableLocking, enableNetworking, abortable);
        return jsi::Object::createFromHostObject(rt, workletRuntime->getHandle());
      });

  methods.addMethod(
      "scheduleOnRuntime",
      [](jsi::Runtime &rt,
         const std::shared_ptr<WorkletRuntimeHandle> &handle,
         std::shared_ptr<SerializableWorklet> worklet,
         const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &arguments,
         const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &resolve,
         const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &reject,
         const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) {
        const auto workletRuntime = handle->getRuntime();
        if (!workletRuntime) [[unlikely]] {
          dropSerializableWorklet(rt, handle->getRuntimeName(), reject);
          return;
        }
        scheduleSerializableWorklet(
            rt, workletRuntime, std::move(worklet), arguments.value(), resolve, reject, scheduleStackArgument);
      });

  methods.addMethod(
      "scheduleOnRuntimeWithId",
      [runtimeManager = runtimeManager_](
          jsi::Runtime &rt,
          RuntimeData::RuntimeId runtimeId,
          std::shared_ptr<SerializableWorklet> worklet,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableArray>, nullptr> &arguments,
          const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &resolve,
          const jsi_utils::OptionalArgument<std::shared_ptr<SerializableRemoteFunction>> &reject,
          const jsi_utils::OptionalArgument<std::string> &scheduleStackArgument) {
        const auto workletRuntime = runtimeManager->getRuntime(runtimeId);
        if (!workletRuntime) {
          if (const auto name = runtimeManager->getAbortedRuntimeName(runtimeId)) [[unlikely]] {
            dropSerializableWorklet(rt, *name, reject);
            return;
          }
          throw jsi::JSError(
              rt, "[Worklets] scheduleOnRuntimeWithId: no worklet runtime found for id " + std::to_string(runtimeId));
        }
        scheduleSerializableWorklet(
            rt, workletRuntime, std::move(worklet), arguments.value(), resolve, reject, scheduleStackArgument);
      });

  methods.addMethod(
      "abortWorkletRuntime", [runtimeManager = runtimeManager_](jsi::Runtime &rt, RuntimeData::RuntimeId runtimeId) {
        const auto workletRuntime = runtimeManager->getRuntime(runtimeId);
        if (!workletRuntime) {
          return runtimeManager->getAbortedRuntimeName(runtimeId).has_value();
        }
        if (workletRuntime->getRuntimeKind() != RuntimeData::RuntimeKind::Worker) {
          throw jsi::JSError(rt, "[Worklets] abortWorkletRuntime: only Worker Runtimes can be aborted.");
        }
        if (!workletRuntime->isAbortable()) {
          throw jsi::JSError(
              rt,
              "[Worklets] abortWorkletRuntime: the Worklet Runtime \"" + workletRuntime->getRuntimeName() +
                  "\" was not created with `abortable: true`.");
        }
        workletRuntime->abort();
        return true;
      });

  methods.addMethod(
      "handlePromise",
      [](jsi::Runtime &rt,
         const jsi::Function &resolveOrRejectFunction,
         const std::shared_ptr<Serializable> &valueOrError) {
        if (resolveOrRejectFunction.getProperty(rt, "__remoteFunction").isUndefined()) [[unlikely]] {
          // TODO: add a fast path for it in TypeScript
          resolveOrRejectFunction.call(rt, valueOrError->toJSValue(rt));
        } else {
          auto resolveOrReject = extractSerializableOrThrow<SerializableRemoteFunction>(rt, resolveOrRejectFunction);
          resolveOrReject->resolveOrRejectPromise(valueOrError);
        }
      });

  methods.addMethod(
      "reportFatalErrorOnJS",
      [jsScheduler = jsScheduler_](const std::string &message, const std::string &stack, const std::string &name) {
        JSLogger::reportFatalErrorOnJS(jsScheduler, JSErrorData{.message = message, .stack = stack, .name = name});
      });

  methods.addMethod(
      "getStaticFeatureFlag", [](const std::string &name) { return worklets::StaticFeatureFlags::getFlag(name); });

  methods.addMethod("setDynamicFeatureFlag", [](const std::string &name, bool value) {
    worklets::DynamicFeatureFlags::setFlag(name, value);
  });

  methods.addMethod("isRuntimeAlive", [runtimeManager = runtimeManager_](RuntimeData::RuntimeId runtimeId) {
    return runtimeManager->isRuntimeAlive(runtimeId);
  });

  methods.addMethod("getCurrentThreadId", [](jsi::Runtime &rt) {
    std::ostringstream stream;
    stream << std::this_thread::get_id();
    return jsi::String::createFromUtf8(rt, stream.str());
  });

  methods.addMethod("createSynchronizable", [](jsi::Runtime &rt, const SynchronizableValue &value, bool isFixed) {
    if (isFixed) {
      return SerializableJSRef::newNativeStateObject(rt, SynchronizableFixed::make(toSynchronizableFixedValue(value)));
    }
    return SerializableJSRef::newNativeStateObject(
        rt, std::make_shared<SynchronizableDynamic>(toSynchronizableSerializable(value)));
  });

  methods.addMethod(
      "synchronizableGetDirty", [](jsi::Runtime &rt, const std::shared_ptr<Synchronizable> &synchronizable) {
        return synchronizableValueToJSValue(rt, synchronizable->getDirty());
      });

  methods.addMethod(
      "synchronizableGetBlocking", [](jsi::Runtime &rt, const std::shared_ptr<Synchronizable> &synchronizable) {
        return synchronizableValueToJSValue(rt, synchronizable->getBlocking());
      });

  methods.addMethod(
      "synchronizableSetBlocking",
      [](const std::shared_ptr<Synchronizable> &synchronizable, const SynchronizableValue &newValue) {
        if (synchronizable->isFixed()) {
          synchronizable->setBlocking(toSynchronizableFixedValue(newValue));
        } else {
          synchronizable->setBlocking(toSynchronizableSerializable(newValue));
        }
      });

  methods.addMethod(
      "synchronizableSetDirty",
      [](const std::shared_ptr<Synchronizable> &synchronizable, const SynchronizableFixedValue &value) {
        synchronizable->setDirty(value);
      });

  methods.addMethod(
      "synchronizableLock", [](const std::shared_ptr<Synchronizable> &synchronizable) { synchronizable->lock(); });

  methods.addMethod(
      "synchronizableUnlock", [](const std::shared_ptr<Synchronizable> &synchronizable) { synchronizable->unlock(); });

  methods.addMethod(
      "createShareable",
      [runtimeManager = runtimeManager_](
          jsi::Runtime &rt,
          RuntimeData::RuntimeId hostRuntimeId,
          const std::shared_ptr<Serializable> &initial,
          bool initSynchronously,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableWorklet>, nullptr> &decorateHost,
          const jsi_utils::DefaultArgument<std::shared_ptr<SerializableWorklet>, nullptr> &decorateGuest)
          -> jsi::Value {
        const auto hostRuntime = runtimeManager->getRuntime(hostRuntimeId);
        if (!hostRuntime) {
          throw jsi::JSError(
              rt, "[Worklets] createShareable: no worklet runtime found for id " + std::to_string(hostRuntimeId));
        }
        const auto shareable = std::make_shared<Shareable>(
            hostRuntime,
            RuntimeIdentity::forWorkletRuntime(runtimeManager, hostRuntime->getRuntimeId()),
            initial,
            initSynchronously,
            decorateHost.value(),
            decorateGuest.value());
        return SerializableJSRef::newNativeStateObject(rt, shareable);
      });

#ifndef NDEBUG
  methods.addMethod(
      "forwardModuleUpdate", [runtimeManager = runtimeManager_](const std::string &code, const std::string &sourceUrl) {
        runtimeManager->forwardModuleUpdate(code, sourceUrl);
      });
#endif // NDEBUG

  methods.addMethod("getUIRuntimeHolder", [uiWorkletRuntime = uiWorkletRuntime_](jsi::Runtime &rt) {
    const auto strongUIWorkletRuntime = uiWorkletRuntime.lock();
    if (!strongUIWorkletRuntime) {
      throw jsi::JSError(rt, "[Worklets] UI Worklet Runtime is not available.");
    }
    auto nativeState = std::make_shared<WorkletRuntimeHolder>(strongUIWorkletRuntime);
    auto obj = jsi::Object(rt);
    obj.setNativeState(rt, std::move(nativeState));
    return obj;
  });

  methods.addMethod("getUISchedulerHolder", [uiScheduler = uiScheduler_](jsi::Runtime &rt) {
    auto nativeState = std::make_shared<UISchedulerHolder>(uiScheduler);
    auto obj = jsi::Object(rt);
    obj.setNativeState(rt, std::move(nativeState));
    return obj;
  });

  /* #region deprecated */

  methods.addMethod(
      "createSerializableLEGACY",
      [hostRuntimeId = hostRuntimeId_](jsi::Runtime &rt, const jsi::Value &value, const jsi::Value &nativeStateSource) {
        react_native_assert(
            hostRuntimeId != RuntimeData::rnRuntimeId &&
            "createSerializableLEGACY should never be called on the React Native runtime.");
        (void)hostRuntimeId;
        const auto shouldRetainRemote = jsi::Value::undefined();
        return makeSerializableClone(rt, value, shouldRetainRemote, nativeStateSource);
      });

  /* #endregion deprecated */

  return obj;
}

} // namespace worklets
