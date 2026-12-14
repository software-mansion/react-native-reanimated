'use strict';

import { getStaticFeatureFlag } from './featureFlags/featureFlags';
import { createSerializable } from './memory/serializable';
import type { RemoteFunction, SerializableRef } from './memory/types';
import { RuntimeKind } from './runtimeKind';
import type { WorkletFunction } from './types';
import { isWorkletFunction } from './workletFunction';
import { WorkletsModule } from './WorkletsModule/NativeWorklets';

const SHOULD_CAPTURE_SCHEDULE_STACK =
  __DEV__ && getStaticFeatureFlag('ENABLE_CROSS_RUNTIME_STACK_TRACES');

type UIJob<Args extends unknown[] = unknown[], ReturnValue = unknown> = [
  worklet: WorkletFunction<Args, ReturnValue>,
  args: Args,
  resolve:
    | ((value: ReturnValue | PromiseLike<ReturnValue>) => void)
    | undefined,
  reject: ((reason: unknown) => void) | undefined,
  scheduleStack: string | undefined,
];

let runOnUIQueue: UIJob[] = [];

function runAsyncUIJob<Args extends unknown[], ReturnValue>(
  workletFunction: WorkletFunction<Args, ReturnValue>,
  workletArgs: Args,
  resolve: (value: ReturnValue | PromiseLike<ReturnValue>) => void,
  reject: (reason: unknown) => void
): void {
  'worklet';
  try {
    const result = workletFunction(...workletArgs);
    const serializedResult = globalThis.__serializer(
      result
    ) as SerializableRef<ReturnValue>;
    globalThis.__workletsModuleProxy.handlePromise(resolve, serializedResult);
  } catch (error) {
    const serializedError = globalThis.__serializer(error);
    globalThis.__workletsModuleProxy.handlePromise(reject, serializedError);
  }
}

let serializableRunAsyncUIJob: SerializableRef | undefined;

function runSyncUIJob<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  args: Args
): SerializableRef<ReturnValue> {
  'worklet';
  return createSerializable(worklet(...args));
}

/**
 * Lets you schedule a function to be executed on the [UI
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 *
 * - The callback executes asynchronously and doesn't return a value.
 * - Passed function and args are automatically
 *   [workletized](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#to-workletize)
 *   and serialized.
 *
 * @param fun - A reference to a function you want to schedule on the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 * @param args - Arguments to pass to the function.
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/scheduleOnUI
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function scheduleOnUI<Args extends unknown[], ReturnValue>(
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): void;

export function scheduleOnUI<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): void {
  if (__DEV__ && !isWorkletFunction(worklet)) {
    throw new Error(
      '[Worklets] `scheduleOnUI` can only be used with worklets.'
    );
  }
  if (__DEV__) {
    // in DEV mode we call serializable conversion here because in case the object
    // can't be converted, we will get a meaningful stack-trace as opposed to the
    // situation when conversion is only done via microtask queue. This does not
    // make the app particularily less efficient as converted objects are cached
    // and for a given worklet the conversion only happens once.
    createSerializable(worklet);
    createSerializable(args);
  }

  enqueueUI(worklet, args);
}

/**
 * Lets you run a function synchronously on the [UI
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime)
 * from the [Main
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#rn-runtime).
 * Passed function and args are automatically
 * [workletized](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#to-workletize)
 * and serialized.
 *
 * - This function cannot be called from the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 * - This function cannot be called from a [Worker
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime).
 *
 * @param fun - A reference to a function you want to execute on the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 * @param args - Arguments to pass to the function.
 * @returns The return value of the function passed as the first argument.
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/runOnUISync
 */
// @ts-expect-error This overload is correct since it's what user sees in their code
// before it's transformed by Worklets Babel plugin.
export function runOnUISync<Args extends unknown[], ReturnValue>(
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): ReturnValue;

export function runOnUISync<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): ReturnValue {
  return WorkletsModule.runOnUISync(
    createSerializable(runSyncUIJob),
    createSerializable([worklet, args]),
    SHOULD_CAPTURE_SCHEDULE_STACK ? (new Error().stack ?? '') : undefined
  );
}

function runWorkletOnJS<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  ...args: Args
): void {
  // remote function that calls a worklet synchronously on the JS runtime
  worklet(...args);
}

/**
 * Lets you schedule a function to be executed on the Main Runtime from any
 * runtime. Check
 * {@link https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds}
 * for more information about the different runtime kinds.
 *
 * Scheduling function from the Main Runtime (we are already on Main Runtime)
 * simply uses `queueMicrotask`.
 *
 * When functions need to be scheduled from the UI Runtime, first function and
 * args are serialized and then the system passes the scheduling responsibility
 * to the JSScheduler. The JSScheduler then uses the RN CallInvoker to schedule
 * the function asynchronously on the JavaScript thread by calling
 * `jsCallInvoker_->invokeAsync()`.
 *
 * When called from a Worker Runtime, it uses the same JSScheduler mechanism.
 *
 * @param fun - A function you want to schedule on the Main Runtime. A function
 *   can be a worklet, a remote function or a regular function.
 * @param args - Arguments to pass to the function.
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/scheduleOnMain
 */
export function scheduleOnMain<Args extends unknown[], ReturnValue>(
  fun:
    | ((...args: Args) => ReturnValue)
    | RemoteFunction
    | WorkletFunction<Args, ReturnValue>,
  ...args: Args
): void {
  'worklet';
  if (globalThis.__RUNTIME_KIND === RuntimeKind.Main) {
    // if we are already on the JS thread, we just schedule the worklet on the JS queue
    queueMicrotask(
      args.length
        ? () => (fun as (...args: Args) => ReturnValue)(...args)
        : (fun as () => ReturnValue)
    );
  } else if (isWorkletFunction<Args, ReturnValue>(fun)) {
    // If `fun` is a worklet, we schedule a call of a remote function `runWorkletOnJS`
    // and pass the worklet as a first argument followed by original arguments.
    scheduleOnMain(runWorkletOnJS<Args, ReturnValue>, fun, ...args);
  } else {
    globalThis.__workletsModuleProxy.scheduleOnMain(
      fun,
      (args.length > 0
        ? globalThis.__serializer(args)
        : undefined) as SerializableRef<Args>,
      SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
    );
  }
}

/**
 * Lets you run a function synchronously on the [Main
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#rn-runtime)
 * from any runtime and get its return value.
 *
 * - This function cannot be called from the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime)
 *   or a [Worker
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#worker-runtime),
 *   unless the [Bundle
 *   Mode](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/) is
 *   enabled.
 *
 * @param fun - A function you want to run on the Main Runtime.
 * @param args - Arguments to pass to the function.
 * @returns The return value of the function passed as the first argument.
 * @see https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/runOnMainSync/
 */
export function runOnMainSync<Args extends unknown[], ReturnValue>(
  fun:
    | ((...args: Args) => ReturnValue)
    | RemoteFunction
    | WorkletFunction<Args, ReturnValue>,
  ...args: Args
): ReturnValue {
  if (globalThis.__RUNTIME_KIND === RuntimeKind.Main) {
    return (fun as (...args: Args) => ReturnValue)(...args);
  }
  return globalThis.__workletsModuleProxy.runOnMainSync(
    isWorkletFunction<Args, ReturnValue>(fun)
      ? globalThis.__serializer(fun)
      : fun,
    (args.length > 0
      ? globalThis.__serializer(args)
      : undefined) as SerializableRef<Args>,
    SHOULD_CAPTURE_SCHEDULE_STACK ? new Error().stack : undefined
  );
}

/**
 * Lets you asynchronously run
 * [workletized](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#to-workletize)
 * functions on the [UI
 * Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 *
 * - This method does not schedule the work immediately but instead waits for
 *   other worklets to be scheduled within the same JS loop. It uses
 *   queueMicrotask to schedule all the worklets at once making sure they will
 *   run within the same frame boundaries on the UI thread.
 *
 * @param fun - A reference to a function you want to execute on the [UI
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/runtimeKinds#ui-runtime).
 *   from the [JavaScript
 *   Runtime](https://docs.swmansion.com/react-native-worklets/docs/fundamentals/glossary#javascript-runtime).
 * @returns A promise that resolves to the return value of the function passed
 *   as the first argument.
 * @see https://docs.swmansion.com/react-native-worklets/docs/threading/runOnUIAsync
 */
export function runOnUIAsync<Args extends unknown[], ReturnValue>(
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): Promise<ReturnValue> {
  if (__DEV__) {
    if (!isWorkletFunction(worklet)) {
      throw new Error(
        '[Worklets] `runOnUIAsync` can only be used with worklets.'
      );
    }
  }
  return new Promise<ReturnValue>((resolve, reject) => {
    if (__DEV__) {
      // in DEV mode we call serializable conversion here because in case the object
      // can't be converted, we will get a meaningful stack-trace as opposed to the
      // situation when conversion is only done via microtask queue. This does not
      // make the app particularily less efficient as converted objects are cached
      // and for a given worklet the conversion only happens once.
      createSerializable(worklet);
      createSerializable(args);
    }

    enqueueUI(
      worklet as WorkletFunction<Args, ReturnValue>,
      args,
      resolve,
      reject
    );
  });
}

function enqueueUI<Args extends unknown[], ReturnValue>(
  worklet: WorkletFunction<Args, ReturnValue>,
  args: Args,
  resolve?: (value: ReturnValue | PromiseLike<ReturnValue>) => void,
  reject?: (reason: unknown) => void
): void {
  const scheduleStack = SHOULD_CAPTURE_SCHEDULE_STACK
    ? new Error().stack
    : undefined;
  const job = [worklet, args, resolve, reject, scheduleStack] as UIJob<
    Args,
    ReturnValue
  >;
  runOnUIQueue.push(job as unknown as UIJob);
  if (runOnUIQueue.length === 1) {
    flushUIQueue();
  }
}

function flushUIQueue(): void {
  queueMicrotask(() => {
    const queue = runOnUIQueue;
    runOnUIQueue = [];
    const jobWorklets: SerializableRef[] = [];
    const jobArguments: SerializableRef<unknown[]>[] = [];
    for (const [workletFunction, workletArgs, resolve, reject] of queue) {
      if (resolve === undefined) {
        jobWorklets.push(createSerializable(workletFunction));
        jobArguments.push(createSerializable(workletArgs));
      } else {
        serializableRunAsyncUIJob ??= createSerializable(runAsyncUIJob);
        jobWorklets.push(serializableRunAsyncUIJob);
        jobArguments.push(
          createSerializable([workletFunction, workletArgs, resolve, reject!])
        );
      }
    }
    const scheduleStacks = SHOULD_CAPTURE_SCHEDULE_STACK
      ? (queue.map(([, , , , scheduleStack]) => scheduleStack) as string[])
      : undefined;
    WorkletsModule.scheduleOnUI(
      WorkletsModule.createSerializableArray(jobWorklets),
      WorkletsModule.createSerializableArray(jobArguments),
      scheduleStacks
    );
  });
}

/**
 * Returns the id of the thread which currently executes JavaScript on the
 * calling Runtime.
 *
 * @returns The id of the current thread.
 * @see https://docs.swmansion.com/react-native-worklets/docs/utility/getCurrentThreadId
 */
export function getCurrentThreadId(): string {
  'worklet';
  return globalThis.__workletsModuleProxy.getCurrentThreadId();
}

/** @deprecated Use {@link scheduleOnMain} instead. */
export const scheduleOnRN = scheduleOnMain;

/** @deprecated Use {@link runOnMainSync} instead. */
export const runOnRNSync = runOnMainSync;
