'use strict';

import {
  evaluateLazyBundles,
  getLazyBundleRegistry,
  getLoadedLazyBundles,
  installLazyBundleRegistrar,
  makeLazyBundleRegistrar,
  registerWorkerRuntimeForLazyBundles,
} from './bundleMode/lazyBundles';
import { isBundleModeEnabled } from './debug/bundleMode';
import { getStaticFeatureFlag } from './featureFlags/featureFlags';
import { addNoBundleModeGuardImplementation } from './guardImplementation';
import {
  getMemorySafeCapturableConsole,
  setupConsole,
  setupConsoleForwarding,
  setupSerializer,
} from './initializers/initializers';
import { createSerializable } from './memory/serializable';
import { serializableMappingCache } from './memory/serializableMappingCache';
import type { SerializableRef } from './memory/types';
import { setupRunLoop } from './runLoop/workletRuntime';
import { RuntimeKind } from './runtimeKind';
import type {
  WorkletFunction,
  WorkletImport,
  WorkletRuntime,
  WorkletRuntimeConfig,
} from './types';
import { isWorkletFunction } from './workletFunction';
import { WorkletsModule } from './WorkletsModule/NativeWorklets';

const SHOULD_CAPTURE_SCHEDULE_STACK =
  __DEV__ && getStaticFeatureFlag('ENABLE_CROSS_RUNTIME_STACK_TRACES');

function createSerializableArguments<Args extends unknown[]>(
  args: Args
): SerializableRef<Args> | undefined {
  return args.length === 0 ? undefined : createSerializable(args);
}

function runAsyncRuntimeJobNoArgs<ReturnValue>(
  worklet: WorkletFunction<[], ReturnValue>,
  resolve: (value: ReturnValue | PromiseLike<ReturnValue>) => void,
  reject: (reason: unknown) => void
): void {
  'worklet';
  try {
    const result = worklet();
    const serializedResult = globalThis.__serializer(
      result
    ) as SerializableRef<ReturnValue>;
    globalThis.__workletsModuleProxy.handlePromise(resolve, serializedResult);
  } catch (error) {
    const serializedError = globalThis.__serializer(error);
    globalThis.__workletsModuleProxy.handlePromise(reject, serializedError);
  }
}

function runAsyncRuntimeJob<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  args: Args,
  resolve: (value: ReturnValue | PromiseLike<ReturnValue>) => void,
  reject: (reason: unknown) => void
): void {
  'worklet';
  try {
    const result = worklet(...args);
    const serializedResult = globalThis.__serializer(
      result
    ) as SerializableRef<ReturnValue>;
    globalThis.__workletsModuleProxy.handlePromise(resolve, serializedResult);
  } catch (error) {
    const serializedError = globalThis.__serializer(error);
    globalThis.__workletsModuleProxy.handlePromise(reject, serializedError);
  }
}

let serializableRunAsyncRuntimeJobNoArgs: SerializableRef | undefined;
let serializableRunAsyncRuntimeJob: SerializableRef | undefined;

/**
 * The ID of the [UI Worklet
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 */
export const UIRuntimeId = RuntimeKind.UI as 2;

/**
 * Lets you create a new JS runtime which can be used to run worklets possibly
 * on different threads than JS or UI thread.
 *
 * @param config - Runtime configuration object - {@link WorkletRuntimeConfig}.
 * @returns WorkletRuntime which is a
 *   `jsi::HostObject<worklets::WorkletRuntimeHandle>` - {@link WorkletRuntime}
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/createWorkletRuntime/
 */
// @ts-expect-error Public API overload.
export function createWorkletRuntime(
  config?: WorkletRuntimeConfig
): WorkletRuntime;

/**
 * @deprecated Please use the new config object signature instead:
 *   `createWorkletRuntime({ name, initializer })`
 *
 *   Lets you create a new JS runtime which can be used to run worklets possibly
 *   on different threads than JS or UI thread.
 * @param name - A name used to identify the runtime which will appear in
 *   devices list in Chrome DevTools.
 * @param initializer - An optional worklet that will be run synchronously on
 *   the same thread immediately after the runtime is created.
 * @returns WorkletRuntime which is a
 *   `jsi::HostObject<worklets::WorkletRuntimeHandle>` - {@link WorkletRuntime}
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/createWorkletRuntime/
 */
export function createWorkletRuntime(
  name?: string,
  initializer?: () => void
): WorkletRuntime;

export function createWorkletRuntime(
  nameOrConfig?: string | WorkletRuntimeConfigInternal,
  initializer?: WorkletFunction<[], void>
): WorkletRuntime {
  const runtimeBoundCapturableConsole =
    globalThis._WORKLETS_BUNDLE_MODE_ENABLED && !__DEV__
      ? null
      : getMemorySafeCapturableConsole();

  let name: string;
  let initializerFn: (() => void) | undefined;
  let queue: 'default' | object | null = 'default';
  let animationQueuePollingRate: number;
  let enableEventLoop = true;
  let enableLocking = true;
  let enableNetworking = true;
  let abortable = false;
  if (typeof nameOrConfig === 'string') {
    name = nameOrConfig;
    initializerFn = initializer;
  } else {
    // TODO: Make anonymous name globally unique.
    name = nameOrConfig?.name ?? 'anonymous';
    initializerFn = nameOrConfig?.initializer;
    if (nameOrConfig?.queue !== undefined) {
      queue = nameOrConfig.queue;
    } else if (nameOrConfig?.useDefaultQueue === false) {
      queue = nameOrConfig.customQueue ?? null;
    }
    animationQueuePollingRate = Math.round(
      nameOrConfig?.animationQueuePollingRate ?? 16
    );
    enableLocking = nameOrConfig?.enableLocking ?? true;
    if (__DEV__ && !enableLocking && nameOrConfig?.enableEventLoop) {
      throw new Error(
        '[Worklets] The Event Loop cannot be enabled on a runtime with locking disabled.'
      );
    }
    if (__DEV__ && queue === null && nameOrConfig?.enableEventLoop) {
      throw new Error(
        '[Worklets] The Event Loop cannot be enabled on a runtime without a queue.'
      );
    }
    enableEventLoop =
      enableLocking && queue !== null
        ? (nameOrConfig?.enableEventLoop ?? true)
        : false;
    /**
     * The networking API depends on the Event Loop - `whatwg-fetch` resolves
     * its responses through `setTimeout`. Without it, requests would hang
     * instead of failing visibly.
     */
    enableNetworking =
      (nameOrConfig?.enableNetworking ?? true) && enableEventLoop;
    abortable = nameOrConfig?.abortable ?? false;
  }

  const useDefaultQueue = queue === 'default';
  const customQueue =
    typeof queue === 'object' && queue !== null ? queue : undefined;

  if (initializerFn !== undefined && !isWorkletFunction(initializerFn)) {
    throw new Error(
      '[Worklets] The initializer passed to `createWorkletRuntime` is not a worklet.'
    );
  }

  const lazyBundleRegistrar = makeLazyBundleRegistrar();
  const lazyBundleRegistry = getLazyBundleRegistry();
  const lazyBundles = getLoadedLazyBundles();
  const deferInitializer = lazyBundles.length > 0 && !!initializerFn;
  const eagerInitializerFn = deferInitializer ? undefined : initializerFn;

  const workletRuntime = WorkletsModule.createWorkletRuntime(
    name,
    createSerializable(() => {
      'worklet';
      setupSerializer();
      if (!globalThis._WORKLETS_BUNDLE_MODE_ENABLED) {
        setupConsole(runtimeBoundCapturableConsole!);
      } else if (__DEV__) {
        setupConsoleForwarding(runtimeBoundCapturableConsole!);
        installLazyBundleRegistrar(lazyBundleRegistrar, lazyBundleRegistry);
        evaluateLazyBundles(lazyBundles);
      }
      if (enableEventLoop) {
        setupRunLoop(animationQueuePollingRate);
      }
      eagerInitializerFn?.();
    }),
    useDefaultQueue,
    customQueue,
    enableEventLoop,
    enableLocking,
    enableNetworking,
    abortable
  );

  /**
   * The initializer can be defined in a lazy chunk. Its closure is unpacked
   * before the runtime runs the initializer worklet above, so it must be sent
   * only after the runtime has evaluated the lazy chunks.
   */
  if (deferInitializer) {
    const deferredInitializerFn = initializerFn!;
    runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      deferredInitializerFn();
    });
  }

  if (queue !== null && enableLocking) {
    const missedLazyBundles = registerWorkerRuntimeForLazyBundles(
      workletRuntime.runtimeId,
      lazyBundles
    );
    if (missedLazyBundles.length > 0) {
      scheduleOnRuntime(workletRuntime, evaluateLazyBundles, missedLazyBundles);
    }
  }

  return workletRuntime;
}

/**
 * Lets you asynchronously run a
 * [worklet](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#worklet)
 * on a [Worker
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime).
 *
 * Check
 * {@link https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds}
 * for more information about the different runtime kinds.
 *
 * - The worklet is scheduled on the Worker Runtime's [Async
 *   Queue](https://github.com/software-mansion/react-native-reanimated/blob/main/packages/react-native-worklets/Common/cpp/worklets/RunLoop/AsyncQueue.h)
 *
 * @param workletRuntime - The runtime to schedule the worklet on.
 * @param worklet - The worklet to schedule.
 * @param args - The arguments to pass to the worklet.
 * @returns The return value of the worklet.
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function scheduleOnRuntime<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): void;

export function scheduleOnRuntime<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): void {
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] The function passed to `scheduleOnRuntime` is not a worklet.'
    );
  }

  WorkletsModule.scheduleOnRuntime(
    workletRuntime,
    createSerializable(worklet),
    createSerializableArguments(args),
    undefined,
    undefined,
    SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
  );
}

if (!isBundleModeEnabled()) {
  function scheduleOnRuntimeWorklet<Args extends unknown[], ReturnValue>(
    workletRuntime: WorkletRuntime,
    worklet: WorkletFunction<Args, ReturnValue>,
    ...args: Args
  ): void {
    'worklet';
    if (__DEV__ && !isWorkletFunction(worklet)) {
      throw new Error(
        '[Worklets] The function passed to `scheduleOnRuntime` is not a worklet.'
      );
    }

    globalThis.__workletsModuleProxy.scheduleOnRuntime(
      workletRuntime,
      globalThis.__serializer(worklet),
      args.length === 0 ? undefined : globalThis.__serializer(args)
    );
  }

  serializableMappingCache.set(
    scheduleOnRuntime,
    createSerializable(scheduleOnRuntimeWorklet)
  );
}

/**
 * Lets you asynchronously run a
 * [worklet](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#worklet)
 * on a [Worker
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime)
 * identified by the runtime's id.
 *
 * Check
 * {@link https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds}
 * for more information about the different runtime kinds.
 *
 * - The worklet is scheduled on the Worker Runtime's [Async
 *   Queue](https://github.com/software-mansion/react-native-reanimated/blob/main/packages/react-native-worklets/Common/cpp/worklets/RunLoop/AsyncQueue.h)
 *
 * @param runtimeId - The id of the runtime to schedule the worklet on.
 * @param worklet - The worklet to schedule.
 * @param args - The arguments to pass to the worklet.
 * @returns The return value of the worklet.
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function scheduleOnRuntimeWithId<Args extends unknown[], ReturnValue>(
  runtimeId: number,
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): void;

export function scheduleOnRuntimeWithId<Args extends unknown[], ReturnValue>(
  runtimeId: number,
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): void {
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] The function passed to `scheduleOnRuntimeWithId` is not a worklet.'
    );
  }

  WorkletsModule.scheduleOnRuntimeWithId(
    runtimeId,
    createSerializable(worklet),
    createSerializableArguments(args),
    undefined,
    undefined,
    SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
  );
}

if (!isBundleModeEnabled()) {
  function scheduleOnRuntimeWithIdWorklet<Args extends unknown[], ReturnValue>(
    runtimeId: number,
    worklet: WorkletFunction<Args, ReturnValue>,
    ...args: Args
  ): void {
    'worklet';
    if (__DEV__ && !isWorkletFunction(worklet)) {
      throw new Error(
        '[Worklets] The function passed to `scheduleOnRuntimeWithId` is not a worklet.'
      );
    }

    globalThis.__workletsModuleProxy.scheduleOnRuntimeWithId(
      runtimeId,
      globalThis.__serializer(worklet),
      args.length === 0 ? undefined : globalThis.__serializer(args)
    );
  }

  serializableMappingCache.set(
    scheduleOnRuntimeWithId,
    createSerializable(scheduleOnRuntimeWithIdWorklet)
  );
}

/**
 * @deprecated Use `scheduleOnRuntime` instead.
 *
 *   Schedule a worklet to execute on the background queue.
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function runOnRuntime<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: (...args: Args) => ReturnValue
): WorkletFunction<Args, ReturnValue>;

export function runOnRuntime<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: WorkletFunction<Args, ReturnValue>
): (...args: Args) => void {
  'worklet';
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] The function passed to `runOnRuntime` is not a worklet.'
    );
  }
  return (...args) => scheduleOnRuntime(workletRuntime, worklet, ...args);
}

type WorkletRuntimeConfigInternal = WorkletRuntimeConfig & {
  initializer?: WorkletFunction<[], void>;
};

/**
 * Lets you run a function synchronously on a [Worker
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime).
 *
 * - This function cannot be called from the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 *   or another [Worker
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime),
 *   unless the [Bundle
 *   Mode](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/) is
 *   enabled.
 *
 * @param workletRuntime - The runtime to run the worklet on.
 * @param worklet - The worklet to run.
 * @param args - The arguments to pass to the worklet.
 * @returns The return value of the worklet.
 */
export function runOnRuntimeSync<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): ReturnValue {
  if (
    __DEV__ &&
    !isWorkletFunction(worklet) &&
    !(worklet as unknown as WorkletImport).__bundleData
  ) {
    throw new Error(
      '[Worklets] The function passed to `runOnRuntimeSync` is not a worklet.'
    );
  }

  return WorkletsModule.runOnRuntimeSync(
    workletRuntime,
    createSerializable(worklet),
    createSerializableArguments(args),
    SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
  );
}

/**
 * Lets you run a function synchronously on a [Worklet
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worklet-runtime)
 * identified by the runtime's id.
 *
 * - This function cannot be called from the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime)
 *   or a [Worker
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime),
 *   unless the [Bundle
 *   Mode](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/) is
 *   enabled.
 * - You can target the UI Runtime with this function by passing
 *   {@link UIRuntimeId} as the `runtimeId` argument.
 *
 * @param runtimeId - The id of the runtime to run the worklet on.
 * @param worklet - The worklet to run.
 * @param args - The arguments to pass to the worklet.
 * @returns The return value of the worklet.
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function runOnRuntimeSyncWithId<Args extends unknown[], ReturnValue>(
  runtimeId: number,
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): ReturnValue;

export function runOnRuntimeSyncWithId<Args extends unknown[], ReturnValue>(
  runtimeId: number,
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): ReturnValue {
  if (
    __DEV__ &&
    !isWorkletFunction(worklet) &&
    !(worklet as unknown as WorkletImport).__bundleData
  ) {
    throw new Error(
      '[Worklets] The function passed to `runOnRuntimeSyncWithId` is not a worklet.'
    );
  }

  return WorkletsModule.runOnRuntimeSyncWithId(
    runtimeId,
    createSerializable(worklet),
    createSerializableArguments(args),
    SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
  );
}

/**
 * Lets you asynchronously run a
 * [worklet](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#worklet)
 * on a [Worker
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime)
 * and get the result via a Promise.
 *
 * - The worklet is scheduled on the Worker Runtime's Async Queue
 * - Returns a Promise that resolves with the worklet's return value
 *
 * @param workletRuntime - The runtime to run the worklet on.
 * @param worklet - The worklet to run.
 * @param args - The arguments to pass to the worklet.
 * @returns A Promise that resolves to the return value of the worklet.
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/runOnRuntimeAsync
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function runOnRuntimeAsync<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): Promise<ReturnValue>;

export function runOnRuntimeAsync<Args extends unknown[], ReturnValue>(
  workletRuntime: WorkletRuntime,
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): Promise<ReturnValue> {
  if (__DEV__) {
    if (!isWorkletFunction(worklet)) {
      throw new Error(
        '[Worklets] The function passed to `runOnRuntimeAsync` is not a worklet.'
      );
    }
  }

  return new Promise<ReturnValue>((resolve, reject) => {
    if (__DEV__) {
      createSerializable(worklet);
      if (args.length > 0) {
        createSerializable(args);
      }
    }

    const scheduleStack = SHOULD_CAPTURE_SCHEDULE_STACK
      ? new Error().stack
      : undefined;

    const serializableResolve = createSerializable(resolve);
    const serializableReject = createSerializable(reject);

    if (args.length === 0) {
      serializableRunAsyncRuntimeJobNoArgs ??= createSerializable(
        runAsyncRuntimeJobNoArgs
      );
      WorkletsModule.scheduleOnRuntime(
        workletRuntime,
        serializableRunAsyncRuntimeJobNoArgs,
        createSerializable([worklet, resolve, reject]),
        serializableResolve,
        serializableReject,
        scheduleStack
      );
    } else {
      serializableRunAsyncRuntimeJob ??= createSerializable(runAsyncRuntimeJob);
      WorkletsModule.scheduleOnRuntime(
        workletRuntime,
        serializableRunAsyncRuntimeJob,
        createSerializable([worklet, args, resolve, reject]),
        serializableResolve,
        serializableReject,
        scheduleStack
      );
    }
  });
}

/**
 * Lets you asynchronously run a
 * [worklet](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#worklet)
 * on a [Worker
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime)
 * identified by the runtime's id.
 *
 * Check
 * {@link https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds}
 * for more information about the different runtime kinds.
 *
 * - The worklet is scheduled on the Worker Runtime's [Async
 *   Queue](https://github.com/software-mansion/react-native-reanimated/blob/main/packages/react-native-worklets/Common/cpp/worklets/RunLoop/AsyncQueue.h)
 *
 * @param runtimeId - The id of the runtime to schedule the worklet on.
 * @param worklet - The worklet to schedule.
 * @param args - The arguments to pass to the worklet.
 * @returns The return value of the worklet.
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function runOnRuntimeAsyncWithId<Args extends unknown[], ReturnValue>(
  runtimeId: number,
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): Promise<ReturnValue>;

export function runOnRuntimeAsyncWithId<Args extends unknown[], ReturnValue>(
  runtimeId: number,
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): Promise<ReturnValue> {
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] The function passed to `runOnRuntimeAsyncWithId` is not a worklet.'
    );
  }

  return new Promise<ReturnValue>((resolve, reject) => {
    if (__DEV__) {
      createSerializable(worklet);
      if (args.length > 0) {
        createSerializable(args);
      }
    }

    const scheduleStack = SHOULD_CAPTURE_SCHEDULE_STACK
      ? new Error().stack
      : undefined;

    const serializableResolve = createSerializable(resolve);
    const serializableReject = createSerializable(reject);

    if (args.length === 0) {
      serializableRunAsyncRuntimeJobNoArgs ??= createSerializable(
        runAsyncRuntimeJobNoArgs
      );
      WorkletsModule.scheduleOnRuntimeWithId(
        runtimeId,
        serializableRunAsyncRuntimeJobNoArgs,
        createSerializable([worklet, resolve, reject]),
        serializableResolve,
        serializableReject,
        scheduleStack
      );
    } else {
      serializableRunAsyncRuntimeJob ??= createSerializable(runAsyncRuntimeJob);
      WorkletsModule.scheduleOnRuntimeWithId(
        runtimeId,
        serializableRunAsyncRuntimeJob,
        createSerializable([worklet, args, resolve, reject]),
        serializableResolve,
        serializableReject,
        scheduleStack
      );
    }
  });
}

if (__DEV__ && !isBundleModeEnabled()) {
  /**
   * QoL guards to give a meaningful error message when the user tries to call
   * these functions on Worklet Runtimes outside of the Bundle Mode.
   */
  addNoBundleModeGuardImplementation(runOnRuntimeAsync);
  addNoBundleModeGuardImplementation(runOnRuntimeAsyncWithId);
  addNoBundleModeGuardImplementation(runOnRuntimeSync);
  addNoBundleModeGuardImplementation(runOnRuntimeSyncWithId);
}

export function getUIRuntimeHolder(): object {
  return WorkletsModule.getUIRuntimeHolder();
}

export function getUISchedulerHolder(): object {
  return WorkletsModule.getUISchedulerHolder();
}

export function abortWorkletRuntime(runtimeId: number): boolean {
  return WorkletsModule.abortWorkletRuntime(runtimeId);
}

if (!isBundleModeEnabled()) {
  function abortWorkletRuntimeWorklet(runtimeId: number): boolean {
    'worklet';
    return globalThis.__workletsModuleProxy.abortWorkletRuntime(runtimeId);
  }

  serializableMappingCache.set(
    abortWorkletRuntime,
    createSerializable(abortWorkletRuntimeWorklet)
  );
}
