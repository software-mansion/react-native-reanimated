#include <jsi/decorator.h>
#include <jsi/jsi.h>
#include <worklets/NativeModules/JSIWorkletsModuleProxy.h>
#include <worklets/Networking/NetworkingInstaller.h>
#include <worklets/Tools/FeatureFlags.h>
#include <worklets/Tools/JSLogger.h>
#include <worklets/Tools/WorkletsJSIUtils.h>
#include <worklets/WorkletRuntime/RuntimeHolder.h>
#include <worklets/WorkletRuntime/ScriptLoader.h>
#include <worklets/WorkletRuntime/WorkletHermesRuntime.h>
#include <worklets/WorkletRuntime/WorkletRuntime.h>
#include <worklets/WorkletRuntime/WorkletRuntimeDecorator.h>
#include <worklets/WorkletRuntime/WorkletRuntimeHandle.h>

#include <exception>
#include <memory>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace worklets {

class AroundLock {
  const std::shared_ptr<std::recursive_mutex> mutex_;

 public:
  explicit AroundLock(const std::shared_ptr<std::recursive_mutex> &mutex) : mutex_(mutex) {}

  void before() const {
    mutex_->lock();
  }

  void after() const {
    mutex_->unlock();
  }
};

class LockableRuntime : public jsi::WithRuntimeDecorator<AroundLock> {
  AroundLock aroundLock_;
  const std::shared_ptr<std::recursive_mutex> runtimeMutex_;
  std::shared_ptr<jsi::Runtime> runtime_;

 public:
  explicit LockableRuntime(
      std::shared_ptr<jsi::Runtime> &runtime,
      const std::shared_ptr<std::recursive_mutex> &runtimeMutex)
      : jsi::WithRuntimeDecorator<AroundLock>(*runtime, aroundLock_),
        aroundLock_(runtimeMutex),
        runtimeMutex_(runtimeMutex),
        runtime_(std::move(runtime)) {}

  ~LockableRuntime() override {
    const std::lock_guard<std::recursive_mutex> lock(*runtimeMutex_);
    runtime_.reset();
  }

  jsi::ICast *castInterface(const jsi::UUID &interfaceUUID) override {
    if (interfaceUUID == IRuntimeIdentityProvider::uuid) {
      return plain().castInterface(interfaceUUID);
    }
    return jsi::WithRuntimeDecorator<AroundLock>::castInterface(interfaceUUID);
  }
};

static std::shared_ptr<jsi::Runtime> makeRuntime(
    const std::shared_ptr<std::recursive_mutex> &runtimeMutex,
    bool enableLocking,
    bool enableMicrotaskQueue,
    RuntimeIdentity identity) {
  auto config = ::hermes::vm::RuntimeConfig::Builder().withMicrotaskQueue(enableMicrotaskQueue).build();
  auto hermesRuntime = facebook::hermes::makeHermesRuntime(config);
  std::shared_ptr<jsi::Runtime> jsiRuntime =
      std::make_shared<WorkletHermesRuntime>(std::move(hermesRuntime), std::move(identity));
  if (!enableLocking) {
    return jsiRuntime;
  }
  return std::make_shared<LockableRuntime>(jsiRuntime, runtimeMutex);
}

WorkletRuntime::WorkletRuntime(
    uint64_t runtimeId,
    const std::weak_ptr<RuntimeManager> &runtimeManager,
    const RuntimeData::RuntimeKind runtimeKind,
    const std::string &name,
    const std::shared_ptr<AsyncQueue> &queue,
    bool enableEventLoop,
    bool enableLocking,
    bool enableNetworking,
    bool abortable)
    : runtimeId_(runtimeId),
      enableLocking_(enableLocking),
      enableNetworking_(enableNetworking),
      abortable_(abortable),
      enableEventLoop_(enableEventLoop),
      runtimeMutex_(std::make_shared<std::recursive_mutex>()),
      microtaskQueueEnabled_(enableEventLoop || runtimeKind == RuntimeData::RuntimeKind::UI),
      runtime_(makeRuntime(
          runtimeMutex_,
          enableLocking_,
          microtaskQueueEnabled_,
          RuntimeIdentity::forWorkletRuntime(runtimeManager, runtimeId))),
      runtimeKind_(runtimeKind),
      name_(name),
      queue_(queue) {
  react_native_assert(
      (enableLocking || !enableEventLoop) &&
      "[Worklets] The Event Loop cannot be enabled on a Worklet Runtime with "
      "locking disabled.");
  react_native_assert(
      (queue_ || !enableEventLoop) &&
      "[Worklets] The Event Loop cannot be enabled on a Worklet Runtime without a queue.");
}

WorkletRuntime::~WorkletRuntime() {
  auto lock = acquireRuntimeLock();
  if (eventLoop_) {
    eventLoop_->abortPending();
    eventLoop_.reset();
  }
  if (queue_) {
    queue_->abortPending(abortToken());
    queue_.reset();
  }
  if (bundleCodeCache_) {
    bundleCodeCache_->clearWhileAlive();
    bundleCodeCache_.reset();
  }
}

std::shared_ptr<WorkletRuntimeHandle> WorkletRuntime::getHandle() {
  std::lock_guard lock(handleMutex_);
  if (auto handle = handle_.lock()) {
    return handle;
  }
  auto handle = std::make_shared<WorkletRuntimeHandle>(shared_from_this());
  handle_ = handle;
  if (aborted_) [[unlikely]] {
    handle->strongRuntime_.reset();
  }
  return handle;
}

void WorkletRuntime::abort() {
  react_native_assert(abortable_ && "[Worklets] Tried to abort a Worklet Runtime that is not abortable.");
  if (aborted_.exchange(true)) [[unlikely]] {
    return;
  }
  if (eventLoop_) {
    eventLoop_->abortPending();
  }
  if (queue_) {
    queue_->stop(abortToken());
  }
  if (const auto networking = networking_.lock()) {
    networking->abortAllForRuntime(runtimeId_);
  }
  if (const auto runtimeManager = findRuntimeIdentity(*runtime_)->lockRuntimeManager()) {
    runtimeManager->onRuntimeAborted(runtimeId_, name_);
  }
  std::lock_guard lock(handleMutex_);
  if (const auto handle = handle_.lock()) {
    handle->strongRuntime_.reset();
  }
}

void WorkletRuntime::init(const std::shared_ptr<JSIWorkletsModuleProxy> &jsiWorkletsModuleProxy) {
  jsi::Runtime &rt = *runtime_;

  rt.setRuntimeData(
      RuntimeData::weakRuntimeUUID,
      std::make_shared<WeakRuntimeHolder>(WeakRuntimeHolder{.weakRuntime = weak_from_this()}));

  const auto jsScheduler = jsiWorkletsModuleProxy->getJSScheduler();
  jsScheduler_ = jsScheduler;
  const auto memoryManager_ = jsiWorkletsModuleProxy->getMemoryManager();
  const auto script = jsiWorkletsModuleProxy->getScript();
  const auto &sourceUrl = jsiWorkletsModuleProxy->getSourceUrl();
  const auto runtimeBindings = jsiWorkletsModuleProxy->getRuntimeBindings();
  const auto bundleModeEnabled = jsiWorkletsModuleProxy->isBundleModeEnabled();
  const auto unpackerLoader = jsiWorkletsModuleProxy->getUnpackerLoader();
  const auto nativeLoggingHook =
      bundleModeEnabled ? runtimeBindings->nativeLoggingHook : RuntimeBindings::NativeLoggingHook{};

  if (enableEventLoop_ && queue_) {
    eventLoop_ = std::make_shared<EventLoop>(name_, weak_from_this());
    eventLoop_->run();
  }

  WorkletRuntimeDecorator::decorate(
      rt,
      runtimeKind_,
      name_,
      jsScheduler,
      microtaskQueueEnabled_,
      jsiWorkletsModuleProxy->toOptimizedObject(rt),
      eventLoop_,
      nativeLoggingHook);

  if constexpr (StaticFeatureFlags::getFlag("RUNTIME_TEST_FLAG")) {
    jsi_utils::installJsiFunction(rt, "__getRootTaskId", [taskState = taskState_](jsi::Runtime &) {
      return jsi::Value(static_cast<double>(taskState->rootTaskId));
    });
  }

  try {
    if (bundleModeEnabled) {
      bundleModeInit(jsScheduler, script, sourceUrl, jsiWorkletsModuleProxy->getNetworking());
    } else {
      legacyModeInit(unpackerLoader);
    }
  } catch (jsi::JSError &e) {
    throw std::runtime_error(
        std::string("[Worklets] Failed to load the bundle on the ") + name_ + " Runtime. Reason: " + e.getMessage());
  }

  try {
    memoryManager_->loadAllCustomSerializables(shared_from_this());
  } catch (jsi::JSError &e) {
    throw std::runtime_error(std::string("[Worklets] Failed to load custom serializables. Reason: ") + e.getMessage());
  }
}

void WorkletRuntime::bundleModeInit(
    const std::shared_ptr<JSScheduler> &jsScheduler,
    const std::shared_ptr<const ScriptBuffer> &script,
    const std::string &sourceUrl,
    const std::shared_ptr<Networking> &networking) {
  jsi::Runtime &rt = *runtime_;

  if (!script) {
    throw std::runtime_error("[Worklets] Expected to receive the bundle, but got nullptr instead.");
  }

  if (networking && enableNetworking_) {
    NetworkingInstaller::install(rt, networking, runtimeId_);
    networking_ = networking;
  }

  rt.global().setProperty(rt, "_WORKLETS_SOURCE_URL", jsi::String::createFromUtf8(rt, sourceUrl));

  ScriptLoader::loadScript(rt, script, sourceUrl);

  const auto *identity = findRuntimeIdentity(rt);
  bundleCodeCache_ = installBundleCodeCache(rt, identity ? *identity : RuntimeIdentity{});
}

void WorkletRuntime::legacyModeInit(const std::shared_ptr<UnpackerLoader> &unpackerLoader) {
  unpackerLoader->installUnpackers(*runtime_);
}

/* #region schedule */

void WorkletRuntime::schedule(std::shared_ptr<SerializableWorklet> worklet, std::shared_ptr<void> dropGuard) const {
  scheduleImpl([worklet = std::move(worklet), dropGuard = std::move(dropGuard)](const WorkletRuntime &workletRuntime) {
    workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run>(worklet);
  });
}

void WorkletRuntime::schedule(
    std::shared_ptr<SerializableWorklet> worklet,
    std::shared_ptr<SerializableArray> arguments,
    std::shared_ptr<void> dropGuard) const {
  scheduleImpl([worklet = std::move(worklet), arguments = std::move(arguments), dropGuard = std::move(dropGuard)](
                   const WorkletRuntime &workletRuntime) {
    workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &rt) {
      const auto scope = jsi::Scope(rt);
      const auto args = arguments->getJSIValueArr(rt);
      workletRuntime.runSyncImpl(worklet, args.data(), args.size());
    });
  });
}

void WorkletRuntime::schedule(
    std::shared_ptr<SerializableArray> serializableArrayOfWorklets,
    std::shared_ptr<SerializableArray> serializableArrayOfArguments) const {
  scheduleImpl(
      [serializableArrayOfWorklets = std::move(serializableArrayOfWorklets),
       serializableArrayOfArguments = std::move(serializableArrayOfArguments)](const WorkletRuntime &workletRuntime) {
        workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &rt) {
          const auto scope = jsi::Scope(rt);
          const auto &worklets = serializableArrayOfWorklets->getList();
          const auto &argumentArrays = serializableArrayOfArguments->getList();
          react_native_assert(worklets.size() == argumentArrays.size());
          for (size_t i = 0; i < worklets.size(); i++) {
            const auto worklet = std::static_pointer_cast<SerializableWorklet>(worklets[i]);
            const auto argumentArray = std::static_pointer_cast<SerializableArray>(argumentArrays[i]);
            const auto args = argumentArray->getJSIValueArr(rt);
            workletRuntime.runSyncImpl(worklet, args.data(), args.size());
          }
        });
      });
}

#ifndef NDEBUG
void WorkletRuntime::scheduleWithStack(
    std::shared_ptr<SerializableWorklet> worklet,
    std::optional<std::string> scheduleStack,
    std::shared_ptr<void> dropGuard) const {
  scheduleImpl([worklet = std::move(worklet),
                scheduleStack = std::move(scheduleStack),
                dropGuard = std::move(dropGuard)](const WorkletRuntime &workletRuntime) {
    workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run, jsi::Value, ScheduleStack::Requested>(worklet, scheduleStack);
  });
}

void WorkletRuntime::scheduleWithStack(
    std::shared_ptr<SerializableWorklet> worklet,
    std::shared_ptr<SerializableArray> arguments,
    std::optional<std::string> scheduleStack,
    std::shared_ptr<void> dropGuard) const {
  scheduleImpl([worklet = std::move(worklet),
                arguments = std::move(arguments),
                scheduleStack = std::move(scheduleStack),
                dropGuard = std::move(dropGuard)](const WorkletRuntime &workletRuntime) {
    workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &rt) {
      const auto scope = jsi::Scope(rt);
      const auto args = arguments->getJSIValueArr(rt);
      workletRuntime.runSyncImpl<MicrotaskCheckpoint::Skip, jsi::Value, ScheduleStack::Requested>(
          worklet, scheduleStack, args.data(), args.size());
    });
  });
}

void WorkletRuntime::scheduleWithStack(
    std::shared_ptr<SerializableArray> serializableArrayOfWorklets,
    std::shared_ptr<SerializableArray> serializableArrayOfArguments,
    std::vector<std::optional<std::string>> scheduleStacks) const {
  const auto batchSize = serializableArrayOfWorklets->getList().size();
  if (scheduleStacks.empty()) {
    scheduleStacks.resize(batchSize);
  }
  react_native_assert(batchSize == scheduleStacks.size());
  scheduleImpl([serializableArrayOfWorklets = std::move(serializableArrayOfWorklets),
                serializableArrayOfArguments = std::move(serializableArrayOfArguments),
                scheduleStacks = std::move(scheduleStacks)](const WorkletRuntime &workletRuntime) {
    workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &rt) {
      const auto scope = jsi::Scope(rt);
      const auto &worklets = serializableArrayOfWorklets->getList();
      const auto &argumentArrays = serializableArrayOfArguments->getList();
      react_native_assert(worklets.size() == argumentArrays.size());
      for (size_t i = 0; i < worklets.size(); i++) {
        workletRuntime.runReportingErrors(scheduleStacks[i], [&] {
          const auto worklet = std::static_pointer_cast<SerializableWorklet>(worklets[i]);
          const auto argumentArray = std::static_pointer_cast<SerializableArray>(argumentArrays[i]);
          const auto args = argumentArray->getJSIValueArr(rt);
          workletRuntime.runSyncImpl<MicrotaskCheckpoint::Skip, jsi::Value, ScheduleStack::Requested>(
              worklet, scheduleStacks[i], args.data(), args.size());
        });
      }
    });
  });
}
#endif // NDEBUG

void WorkletRuntime::schedule(std::function<void(jsi::Runtime &)> job) const {
  scheduleImpl([job = std::move(job)](const WorkletRuntime &workletRuntime) {
    workletRuntime.runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &rt) {
#ifndef NDEBUG
      try {
        job(rt);
      } catch (jsi::JSError &e) {
        JSLogger::handleJSError(workletRuntime.jsScheduler_, rt, workletRuntime.name_, e, std::nullopt);
      }
#else
      job(rt);
#endif // NDEBUG
    });
  });
}

void WorkletRuntime::scheduleImpl(ScheduledJob job) const {
  if (aborted_) [[unlikely]] {
    return;
  }

  react_native_assert(
      queue_ &&
      "[Worklets] Tried to invoke `schedule` on a Worklet Runtime but the "
      "async queue is not set. Recreate the runtime with a valid async queue.");

  queue_->push(
      [job = std::move(job), weakThis = weak_from_this()] {
        const auto strongThis = weakThis.lock();
        if (!strongThis) {
          return;
        }

        auto lock = strongThis->acquireRuntimeLock();
        if (strongThis->isAborted()) [[unlikely]] {
          return;
        }
#ifndef NDEBUG
        strongThis->runReportingErrors(std::nullopt, [&] { job(*strongThis); });
#else
        job(*strongThis);
#endif // NDEBUG
      },
      abortToken());
}

auto WorkletRuntime::runSyncAndDrainMicrotasksSerializedWithArguments(
    const std::shared_ptr<SerializableWorklet> &worklet,
    const std::shared_ptr<SerializableArray> &arguments) const -> std::shared_ptr<Serializable> {
  auto lock = acquireRuntimeLock();
  auto &rt = getJSIRuntime();
  const auto scope = jsi::Scope(rt);
  return runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &innerRt) {
    const auto args = arguments->getJSIValueArr(innerRt);
    return runSyncImpl<MicrotaskCheckpoint::Skip, std::shared_ptr<Serializable>>(worklet, args.data(), args.size());
  });
}

SyncReturnValue WorkletRuntime::runSyncAndDrainMicrotasksDirect(
    const std::shared_ptr<Serializable> &callable,
    const std::shared_ptr<SerializableArray> &args
#ifndef NDEBUG
    ,
    const std::optional<std::string> &scheduleStack
#endif // NDEBUG
) const {
  auto lock = acquireRuntimeLock();
  auto &rt = getJSIRuntime();
  const auto scope = jsi::Scope(rt);
  return invokeWithMicrotaskCheckpointPolicyImpl<MicrotaskCheckpoint::Run>([&]() -> SyncReturnValue {
    auto function = callable->toJSValue(rt).getObject(rt).getFunction(rt);
#ifndef NDEBUG
    const RequestedScheduleStack stackCtx{scheduleStack};
#else
    const NoScheduleStack stackCtx{};
#endif // NDEBUG
    jsi::Value result;
    if (args) {
      const auto jsArgs = args->getJSIValueArr(rt);
      result = invoke(rt, function, stackCtx, jsArgs.data(), jsArgs.size());
    } else {
      result = invoke(rt, function, stackCtx);
    }

    if (result.isUndefined()) {
      return std::monostate{};
    }
    if (result.isNull()) {
      return nullptr;
    }
    if (result.isBool()) {
      return result.getBool();
    }
    if (result.isNumber()) {
      return result.getNumber();
    }

#ifndef NDEBUG
    try {
      auto serialized = rt.global().getPropertyAsFunction(rt, "__serializer").call(rt, result);
      return extractSerializableOrThrow(rt, serialized);
    } catch (jsi::JSError &e) {
      JSLogger::handleJSError(jsScheduler_, rt, name_, e, scheduleStack);
      return std::monostate{};
    }
#else
    auto serialized = rt.global().getPropertyAsFunction(rt, "__serializer").call(rt, result);
    return extractSerializableOrThrow(rt, serialized);
#endif // NDEBUG
  });
}

#ifndef NDEBUG
auto WorkletRuntime::runSyncWithStackAndDrainMicrotasksSerializedWithArguments(
    const std::shared_ptr<SerializableWorklet> &worklet,
    const std::shared_ptr<SerializableArray> &arguments,
    const std::optional<std::string> &scheduleStack) const -> std::shared_ptr<Serializable> {
  auto lock = acquireRuntimeLock();
  auto &rt = getJSIRuntime();
  const auto scope = jsi::Scope(rt);
  return runSyncImpl<MicrotaskCheckpoint::Run>([&](jsi::Runtime &innerRt) {
    const auto args = arguments->getJSIValueArr(innerRt);
    return runSyncImpl<MicrotaskCheckpoint::Skip, std::shared_ptr<Serializable>, ScheduleStack::Requested>(
        worklet, scheduleStack, args.data(), args.size());
  });
}
#endif // NDEBUG

/* #endregion */

std::shared_ptr<WorkletRuntime> extractWorkletRuntime(jsi::Runtime &rt, const jsi::Value &value) {
  auto workletRuntime = value.getObject(rt).getHostObject<WorkletRuntimeHandle>(rt)->getRuntime();
  if (!workletRuntime) [[unlikely]] {
    throw jsi::JSError(rt, "[Worklets] Cannot extract an aborted Worklet Runtime.");
  }
  return workletRuntime;
}

void scheduleOnRuntime(
    jsi::Runtime &rt,
    const jsi::Value &workletRuntimeValue,
    const jsi::Value &serializableWorkletValue) {
  const auto workletRuntime = workletRuntimeValue.getObject(rt).getHostObject<WorkletRuntimeHandle>(rt)->getRuntime();
  if (!workletRuntime) [[unlikely]] {
    return;
  }
  auto serializableWorklet = extractSerializableOrThrow<SerializableWorklet>(
      rt,
      serializableWorkletValue,
      "[Worklets] Function passed to `_scheduleOnRuntime` is not a serializable worklet.");
  workletRuntime->schedule(serializableWorklet);
}

std::weak_ptr<WorkletRuntime> WorkletRuntime::getWeakRuntimeFromJSIRuntime(jsi::Runtime &rt) {
  auto runtimeData = rt.getRuntimeData(RuntimeData::weakRuntimeUUID);
  if (!runtimeData) [[unlikely]] {
    throw std::runtime_error(
        "[Worklets] No weak runtime data found on the provided JSI runtime."
        " Perhaps the JSI Runtime is not a WorkletRuntime?");
  }
  auto weakHolder = std::static_pointer_cast<WeakRuntimeHolder>(runtimeData);
  return weakHolder->weakRuntime;
}

} // namespace worklets
