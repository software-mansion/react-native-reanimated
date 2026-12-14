'use strict';

import {
  getLazyBundleRegistry,
  installLazyBundleLoader,
  installLazyBundlePropagation,
  installLazyBundleRegistrar,
  makeLazyBundleRegistrar,
} from '../bundleMode/lazyBundles';
import { silenceHMRWarnings } from '../bundleMode/metroOverrides';
import { forwardModuleUpdatesToWorkletRuntimes } from '../bundleMode/moduleUpdates';
import { registerReportFatalRemoteError } from '../debug/errors';
import { installCustomSerializableUnpacker } from '../memory/customSerializableUnpacker';
import { installRemoteFunctionUnpacker } from '../memory/remoteFunctionUnpacker';
import { createSerializable } from '../memory/serializable';
import { installShareableGuestUnpacker } from '../memory/shareableGuestUnpacker';
import { installShareableHostUnpacker } from '../memory/shareableHostUnpacker';
import { createSynchronizable } from '../memory/synchronizable';
import { installSynchronizableUnpacker } from '../memory/synchronizableUnpacker';
import type { FixedSynchronizable } from '../memory/types';
import { workletValueUnpacker } from '../memory/workletUnpacker';
import { installNetworking } from '../networking/install';
import { setupQueueMicrotask } from '../runLoop/common/queueMicrotaskPolyfill';
import { setupSetImmediate } from '../runLoop/common/setImmediatePolyfill';
import { setupSetInterval } from '../runLoop/common/setIntervalPolyfill';
import { setupRequestAnimationFrame } from '../runLoop/uiRuntime/requestAnimationFrame';
import { setupSetTimeout } from '../runLoop/uiRuntime/setTimeoutPolyfill';
import { RuntimeKind } from '../runtimeKind';
import { runOnUISync, scheduleOnMain } from '../threads';
import type { ValueUnpacker } from '../types';
import { isWorkletFunction } from '../workletFunction';
import { WorkletsModule } from '../WorkletsModule/NativeWorklets';

if (globalThis.__RUNTIME_KIND === undefined) {
  // The only runtime that doesn't have `__RUNTIME_KIND` preconfigured
  // is the Main Runtime. We must set it as soon as possible.
  globalThis.__RUNTIME_KIND = RuntimeKind.Main;
}

let capturableConsole: typeof console;

/**
 * Currently there seems to be a bug in the JSI layer which causes a crash when
 * we try to copy some of the console methods, i.e. `clear` or `dirxml`.
 *
 * The crash happens only in React Native 0.75. It's not reproducible in neither
 * 0.76 nor 0.74. It also happens only in the configuration of a debug app and
 * production bundle.
 *
 * I haven't yet discovered what exactly causes the crash. It's tied to the
 * console methods sometimes being `HostFunction`s. Therefore, as a workaround
 * we don't copy the methods as they are in the original console object, we copy
 * JavaScript wrappers instead.
 */
export function getMemorySafeCapturableConsole(): typeof console {
  if (capturableConsole) {
    return capturableConsole;
  }

  const consoleCopy = Object.fromEntries(
    Object.entries(console).map(([methodName, method]) => {
      const methodWrapper = function methodWrapper(...args: unknown[]) {
        return method(...args);
      };
      if (method.name) {
        /**
         * Set the original method name as the wrapper name if available.
         *
         * It might be unnecessary but if we want to fully mimic the console
         * object we should take into the account the fact some code might rely
         * on the method name.
         */
        Object.defineProperty(methodWrapper, 'name', {
          value: method.name,
          writable: false,
        });
      }
      return [methodName, methodWrapper];
    })
  );

  capturableConsole = consoleCopy as unknown as typeof console;

  return consoleCopy as unknown as typeof console;
}

// This is only used in DEV mode, it's necessary to see the logs in metro / devtools
export function setupConsoleForwarding(boundCapturableConsole: typeof console) {
  'worklet';

  globalThis.nativeLoggingHook = (message: string, level: number) => {
    switch (level) {
      case 0:
        scheduleOnMain(boundCapturableConsole.debug, message);
        break;
      case 1:
        scheduleOnMain(boundCapturableConsole.log, message);
        break;
      case 2:
        scheduleOnMain(boundCapturableConsole.warn, message);
        break;
      case 3:
        scheduleOnMain(boundCapturableConsole.error, message);
        break;
      default:
        scheduleOnMain(boundCapturableConsole.log, message);
    }
  };
}

export function setupSerializer() {
  'worklet';
  globalThis.__serializer = createSerializable;
}

export function setupAnonymousRuntimeCounter(
  counter: FixedSynchronizable<number>
) {
  'worklet';
  globalThis.__anonymousRuntimeCounter = counter;
}

let initialized = false;

export function init() {
  if (initialized) {
    return;
  }
  initialized = true;

  if (__DEV__) {
    const testWorklet = () => {
      'worklet';
    };
    if (!isWorkletFunction(testWorklet)) {
      throw new Error(
        `[Worklets] Failed to create a worklet. See https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#failed-to-create-a-worklet for more details.`
      );
    }
  }

  initializeRuntime();

  if (globalThis.__RUNTIME_KIND !== RuntimeKind.Main) {
    initializeWorkletRuntime();
  } else {
    initializeMainRuntime();
    installMainBindingsOnUIRuntime();
  }
}

/** A function that should be run on any kind of runtime. */
function initializeRuntime() {
  globalThis.__valueUnpacker = workletValueUnpacker as ValueUnpacker;
  installSynchronizableUnpacker();
  installCustomSerializableUnpacker();
  installShareableHostUnpacker();
  installShareableGuestUnpacker();
  installRemoteFunctionUnpacker();
}

/** A function that should be run only on Main Runtime. */
function initializeMainRuntime() {
  registerReportFatalRemoteError();
  setupSerializer();
  setupAnonymousRuntimeCounter(createSynchronizable(0, { fixedType: true }));

  if (__DEV__) {
    installLazyBundlePropagation();
    forwardModuleUpdatesToWorkletRuntimes(
      require('metro-runtime/src/modules/HMRClient')
    );
  }
}

/** A function that should be run only on Worklet runtimes. */
function initializeWorkletRuntime() {
  if (__DEV__) {
    silenceHMRWarnings();
    installLazyBundleLoader();
  }

  installNetworking();
}

/**
 * A function that should be run on the Main Runtime to configure the UI Runtime
 * with callback bindings.
 */
function installMainBindingsOnUIRuntime() {
  if (!WorkletsModule) {
    throw new Error(
      '[Worklets] Worklets are trying to initialize the UI runtime without a valid WorkletsModule'
    );
  }

  const runtimeBoundCapturableConsole = __DEV__
    ? getMemorySafeCapturableConsole()
    : null;

  const lazyBundleRegistrar = makeLazyBundleRegistrar();
  const lazyBundleRegistry = getLazyBundleRegistry();
  const anonymousRuntimeCounter = globalThis.__anonymousRuntimeCounter;

  runOnUISync(() => {
    'worklet';
    setupAnonymousRuntimeCounter(anonymousRuntimeCounter);
    if (__DEV__) {
      setupConsoleForwarding(runtimeBoundCapturableConsole!);
      installLazyBundleRegistrar(lazyBundleRegistrar, lazyBundleRegistry);
    }

    setupQueueMicrotask();
    setupRequestAnimationFrame();
    setupSetTimeout();
    setupSetImmediate();
    setupSetInterval();
    setupSerializer();
  });
}
