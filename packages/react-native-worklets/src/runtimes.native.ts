'use strict';

import {
  evaluateLazyBundles,
  getLazyBundleRegistry,
  getLoadedLazyBundles,
  installLazyBundleRegistrar,
  makeLazyBundleRegistrar,
  registerWorkerRuntimeForLazyBundles,
} from './bundleMode/lazyBundles';
import { getStaticFeatureFlag } from './featureFlags/featureFlags';
import {
  getMemorySafeCapturableConsole,
  setupConsoleForwarding,
  setupSerializer,
} from './initializers/initializers';
import {
  createSerializable,
  createFlatSerializable,
} from './memory/serializable';
import type { SerializableRef } from './memory/types';
import { setupRunLoop } from './runLoop/workletRuntime';
import { RuntimeKind } from './runtimeKind';
import type {
  WorkletFunction,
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

function runSyncRuntimeJob<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  args: Args
): SerializableRef<ReturnValue> {
  'worklet';
  return createFlatSerializable(
    worklet(...args)
  ) as SerializableRef<ReturnValue>;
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
 *   `jsi::HostObject<worklets::WorkletRuntime>` - {@link WorkletRuntime}
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/createWorkletRuntime/
 */
// @ts-expect-error Public API overload.
export function createWorkletRuntime(
  config?: WorkletRuntimeConfig
): WorkletRuntime;

export function createWorkletRuntime(
  config?: WorkletRuntimeConfigInternal
): WorkletRuntime {
  const runtimeBoundCapturableConsole = __DEV__
    ? getMemorySafeCapturableConsole()
    : null;

  // TODO: Make anonymous name globally unique.
  const name = config?.name ?? 'anonymous';
  const initializerFn = config?.initializer;
  const queue = config?.queue !== undefined ? config.queue : 'default';
  const animationQueuePollingRate = Math.round(
    config?.animationQueuePollingRate ?? 16
  );
  const enableLocking = config?.enableLocking ?? true;
  if (__DEV__ && !enableLocking && config?.enableEventLoop) {
    throw new Error(
      '[Worklets] The Event Loop cannot be enabled on a runtime with locking disabled.'
    );
  }
  if (__DEV__ && queue === null && config?.enableEventLoop) {
    throw new Error(
      '[Worklets] The Event Loop cannot be enabled on a runtime without a queue.'
    );
  }
  const enableEventLoop =
    enableLocking && queue !== null ? (config?.enableEventLoop ?? true) : false;
  /**
   * The networking API depends on the Event Loop - `whatwg-fetch` resolves its
   * responses through `setTimeout`. Without it, requests would hang instead of
   * failing visibly.
   */
  const enableNetworking =
    (config?.enableNetworking ?? true) && enableEventLoop;
  const abortable = config?.abortable ?? false;

  const useDefaultQueue = queue === 'default';
  const customQueue =
    typeof queue === 'object' && queue !== null ? queue : undefined;

  if (initializerFn && !isWorkletFunction(initializerFn)) {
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
      if (__DEV__) {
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

type WorkletRuntimeConfigInternal = WorkletRuntimeConfig & {
  initializer?: WorkletFunction<[], void>;
};

/**
 * Lets you run a function synchronously on a [Worker
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime).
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
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] The function passed to `runOnRuntimeSync` is not a worklet.'
    );
  }

  return WorkletsModule.runOnRuntimeSync(
    workletRuntime,
    createSerializable(runSyncRuntimeJob),
    createSerializable([worklet, args]),
    SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
  );
}

/**
 * Lets you run a function synchronously on a [Worklet
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worklet-runtime)
 * identified by the runtime's id.
 *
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
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] The function passed to `runOnRuntimeSyncWithId` is not a worklet.'
    );
  }

  return WorkletsModule.runOnRuntimeSyncWithId(
    runtimeId,
    createSerializable(runSyncRuntimeJob),
    createSerializable([worklet, args]),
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
      createSerializable(args);
    }

    const scheduleStack = SHOULD_CAPTURE_SCHEDULE_STACK
      ? new Error().stack
      : undefined;

    const serializableResolve = createSerializable(resolve);
    const serializableReject = createSerializable(reject);

    WorkletsModule.scheduleOnRuntime(
      workletRuntime,
      createSerializable(runAsyncRuntimeJob),
      createSerializable([worklet, args, resolve, reject]),
      serializableResolve,
      serializableReject,
      scheduleStack
    );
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
      createSerializable(args);
    }

    const scheduleStack = SHOULD_CAPTURE_SCHEDULE_STACK
      ? new Error().stack
      : undefined;

    const serializableResolve = createSerializable(resolve);
    const serializableReject = createSerializable(reject);

    WorkletsModule.scheduleOnRuntimeWithId(
      runtimeId,
      createSerializable(runAsyncRuntimeJob),
      createSerializable([worklet, args, resolve, reject]),
      serializableResolve,
      serializableReject,
      scheduleStack
    );
  });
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
