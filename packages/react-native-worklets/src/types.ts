/* eslint-disable reanimated/use-global-this */
'use strict';

import type { RuntimeKind } from './runtimeKind';

/** Public globals to be exposed to the user. */
declare global {
  /**
   * @deprecated Use {@link __RUNTIME_KIND} instead.
   *
   *   This global variable is a diagnostic/development tool.
   *
   *   It's `true` on Worklet Runtimes and `false` on React Native Runtime.
   */
  var _WORKLET: boolean | undefined;

  /**
   * This ArrayBuffer contains the memory address of `jsi::Runtime` which is the
   * Reanimated UI runtime.
   */
  var _WORKLET_RUNTIME: ArrayBuffer;

  /**
   * This global variable is used to determine the kind of the current runtime.
   * You can use it directly to differentiate between runtimes. However, the
   * recommended way for differentiating is to use the {@link getRuntimeKind}
   * function.
   *
   * - Value _1_: React Native Runtime
   * - Value _2_: UI Worklet Runtime
   * - Value _3_: Worker Worklet Runtime
   */
  var __RUNTIME_KIND: RuntimeKind | 1 | 2 | 3;

  /**
   * Use it to schedule a function to be executed after all
   * `requestAnimationFrame` callbacks but before the next frame is rendered.
   * This is useful to collect all updates which happened when the animation
   * frame queue was flushed.
   *
   * **Available only on the UI Runtime.**
   */
  var requestAnimationFrameFinalizer: (callback: () => void) => void;
}

export type WorkletRuntime = {
  __hostObjectWorkletRuntime: never;
  readonly name: string;
  readonly runtimeId: number;
};

export type WorkletStackDetails = [
  error: Error,
  lineOffset: number,
  columnOffset: number,
];

type WorkletClosure = unknown[];

interface WorkletInitData {
  /** Only when bytecode isn't toggled. */
  code?: string;
  /** Only in production builds and explicitly toggled. */
  bytecode?: ArrayBuffer;
  /** Only in dev builds. */
  location?: string;
  /** Only in dev builds. */
  sourceMap?: string;
}

interface WorkletProps {
  __closure?: WorkletClosure;
  __workletHash: number;
  /** Only in Legacy Eval Mode. */
  __initData?: WorkletInitData;
  /** `__stackDetails` is removed after parsing. */
  __stackDetails?: WorkletStackDetails;
  /** Only in dev builds. */
  __pluginVersion?: string;
}

export type WorkletFunction<
  TArgs extends unknown[] = unknown[],
  TReturn = unknown,
> = ((...args: TArgs) => TReturn) & WorkletProps;

export interface WorkletFactory<
  TArgs extends unknown[] = unknown[],
  TReturn = unknown,
  TClosureVariables extends unknown[] = unknown[],
> {
  (closureVariables: TClosureVariables): WorkletFunction<TArgs, TReturn>;
}

export type ValueUnpacker = WorkletFunction<
  [objectToUnpack: unknown, category?: string],
  unknown
>;

export interface WorkletImport {
  __bundleData: {
    /** Id of the module which is the source of the import. */
    source: number;
    /** The name of the imported value. */
    imported: string;
  };
}

type WorkletRuntimeConfigBase = {
  /** The name of the worklet runtime. */
  name?: string;
  /**
   * A worklet that will be run immediately after the runtime is created and
   * before any other worklets.
   */
  initializer?: () => void;
  /**
   * Determines whether the networking API (`fetch`, `XMLHttpRequest` and
   * their supporting globals) is installed on the runtime. Effective only in
   * Bundle Mode. If not specified, it defaults to `true`.
   */
  enableNetworking?: boolean;
  /**
   * Determines whether the runtime can be stopped with
   * `abortWorkletRuntime`. A custom queue drops the runtime's pending jobs
   * only if it implements `AsyncQueue::stop`. If not specified, it defaults to
   * `false`.
   */
  abortable?: boolean;
};

/** Configuration object for creating a worklet runtime. */
export type WorkletRuntimeConfig = WorkletRuntimeConfigBase &
  (
    | {
        /**
         * Determines whether to enable the default Event Loop, which provides
         * `setTimeout`, `setInterval`, `requestAnimationFrame` and other
         * scheduling APIs. If not specified, it defaults to `true`. Cannot be
         * enabled when {@link enableLocking} is set to `false` or when
         * `queue` is `null`.
         */
        enableEventLoop?: boolean;
        /**
         * Determines whether access to the underlying JS runtime is
         * synchronized with a mutex around every JSI operation. If not
         * specified, it defaults to `true`. Can be disabled only together
         * with the Event Loop.
         *
         * Runtime without locking doesn't receive HMR updates
         * and new Custom Serializable registrations. In Bundle Mode, it also
         * doesn't receive the lazy chunks that the RN Runtime loads after the
         * runtime was created. All of these updates run code on the runtime
         * from another thread, which is not safe without the mutex.
         *
         * Disable only when you can guarantee thread safety of all access to the runtime.
         */
        enableLocking?: true;
      }
    | {
        /**
         * The Event Loop cannot be enabled on a runtime with
         * {@link enableLocking} set to `false`.
         */
        enableEventLoop?: false;
        /**
         * Determines whether access to the underlying JS runtime is
         * synchronized with a mutex around every JSI operation. If not
         * specified, it defaults to `true`. Can be disabled only together
         * with the Event Loop.
         *
         * Runtime without locking doesn't receive HMR updates
         * and new Custom Serializable registrations. In Bundle Mode, it also
         * doesn't receive the lazy chunks that the RN Runtime loads after the
         * runtime was created. All of these updates run code on the runtime
         * from another thread, which is not safe without the mutex.
         *
         * Disable only when you can guarantee thread safety of all access to the runtime.
         */
        enableLocking: false;
      }
  ) &
  (
    | {
        /**
         * Time interval in milliseconds between polling of frame callbacks
         * scheduled by requestAnimationFrame. If not specified, it defaults
         * to 16 ms. Cannot be set when {@link enableVSync} is set to `true`.
         */
        animationQueuePollingRate?: number;
        /**
         * Determines whether frame callbacks scheduled by
         * requestAnimationFrame are flushed on the display v-sync signal
         * instead of on a timer. If not specified, it defaults to `false`.
         */
        enableVSync?: false;
      }
    | {
        /**
         * The polling rate cannot be set on a runtime with
         * {@link enableVSync} set to `true`.
         */
        animationQueuePollingRate?: never;
        /**
         * Determines whether frame callbacks scheduled by
         * requestAnimationFrame are flushed on the display v-sync signal
         * instead of on a timer. If not specified, it defaults to `false`.
         * Available only on a runtime with the default queue and the Event
         * Loop.
         */
        enableVSync: true;
        enableEventLoop?: true;
        enableLocking?: true;
        queue?: 'default';
        useDefaultQueue?: true;
        customQueue?: never;
      }
  ) &
  (
    | {
        /**
         * The queue used for scheduling worklets on this runtime.
         *
         * - `'default'` (the default): use the built-in queue implementation.
         * - An object implementing the C++ `AsyncQueue` interface from
         *   `<worklets/RunLoop/AsyncQueue.h>`: use the provided custom queue.
         * - `null`: do not attach any queue to the runtime. The Event Loop is
         *   disabled on such a runtime. In Bundle Mode, such a runtime doesn't
         *   receive the lazy chunks that the RN Runtime loads after the runtime
         *   was created, because they can only be delivered as a job on the
         *   runtime's queue.
         */
        queue?: 'default' | object | null;
        useDefaultQueue?: never;
        customQueue?: never;
      }
    | {
        queue?: never;
        /** @deprecated Use {@link queue} instead. */
        useDefaultQueue?: true;
        /** @deprecated Use {@link queue} instead. */
        customQueue?: never;
      }
    | {
        queue?: never;
        /** @deprecated Use {@link queue} instead. */
        useDefaultQueue: false;
        /** @deprecated Use {@link queue} instead. */
        customQueue?: object;
      }
  );
