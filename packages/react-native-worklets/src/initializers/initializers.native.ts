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
import { bundleValueUnpacker } from '../memory/bundleUnpacker';
import { installCustomSerializableUnpacker } from '../memory/customSerializableUnpacker';
import { installRemoteFunctionUnpacker } from '../memory/remoteFunctionUnpacker';
import { makeShareableCloneOnUIRecursive } from '../memory/serializable';
import { installShareableGuestUnpacker } from '../memory/shareableGuestUnpacker';
import { installShareableHostUnpacker } from '../memory/shareableHostUnpacker';
import { installSynchronizableUnpacker } from '../memory/synchronizableUnpacker';
import { installValueUnpacker } from '../memory/valueUnpacker';
import { installNetworking } from '../networking/install';
import { setupQueueMicrotask } from '../runLoop/common/queueMicrotaskPolyfill';
import { setupSetImmediate } from '../runLoop/common/setImmediatePolyfill';
import { setupSetInterval } from '../runLoop/common/setIntervalPolyfill';
import { setupRequestAnimationFrame } from '../runLoop/uiRuntime/requestAnimationFrame';
import { setupSetTimeout } from '../runLoop/uiRuntime/setTimeoutPolyfill';
import { RuntimeKind } from '../runtimeKind';
import { runOnUISync, scheduleOnRN } from '../threads';
import type { ValueUnpacker } from '../types';
import { isWorkletFunction } from '../workletFunction';
import { WorkletsModule } from '../WorkletsModule/NativeWorklets';

if (globalThis.__RUNTIME_KIND === undefined) {
  // The only runtime that doesn't have `__RUNTIME_KIND` preconfigured
  // is the RN Runtime. We must set it as soon as possible.
  globalThis.__RUNTIME_KIND = RuntimeKind.ReactNative;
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

export function setupConsole(boundCapturableConsole: typeof console) {
  'worklet';
  // @ts-ignore TypeScript doesn't like that there are missing methods in console object, but we don't provide all the methods for the UI runtime console version
  globalThis.console = {
    assert: (...args) => scheduleOnRN(boundCapturableConsole.assert, ...args),
    debug: (...args) => scheduleOnRN(boundCapturableConsole.debug, ...args),
    log: (...args) => scheduleOnRN(boundCapturableConsole.log, ...args),
    warn: (...args) => scheduleOnRN(boundCapturableConsole.warn, ...args),
    error: (...args) => scheduleOnRN(boundCapturableConsole.error, ...args),
    info: (...args) => scheduleOnRN(boundCapturableConsole.info, ...args),
  };
}

// This is only used in DEV mode in Bunde Mode, it's necessary to see the logs in metro / devtools
export function setupConsoleForwarding(boundCapturableConsole: typeof console) {
  'worklet';

  globalThis.nativeLoggingHook = (message: string, level: number) => {
    switch (level) {
      case 0:
        scheduleOnRN(boundCapturableConsole.debug, message);
        break;
      case 1:
        scheduleOnRN(boundCapturableConsole.log, message);
        break;
      case 2:
        scheduleOnRN(boundCapturableConsole.warn, message);
        break;
      case 3:
        scheduleOnRN(boundCapturableConsole.error, message);
        break;
      default:
        scheduleOnRN(boundCapturableConsole.log, message);
    }
  };
}

export function setupSerializer() {
  'worklet';
  globalThis.__serializer = makeShareableCloneOnUIRecursive;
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

  if (globalThis.__RUNTIME_KIND !== RuntimeKind.ReactNative) {
    initializeWorkletRuntime();
  } else {
    initializeRNRuntime();
    installRNBindingsOnUIRuntime();
  }
}

/** A function that should be run on any kind of runtime. */
function initializeRuntime() {
  if (globalThis._WORKLETS_BUNDLE_MODE_ENABLED) {
    globalThis.__valueUnpacker = bundleValueUnpacker as ValueUnpacker;
    Object.defineProperty(globalThis, '__workletsDefaultValueUnpacker', {
      value: bundleValueUnpacker,
      configurable: true,
      writable: false,
      enumerable: false,
    });
  } else {
    installValueUnpacker();
  }
  installSynchronizableUnpacker();
  installCustomSerializableUnpacker();
  installShareableHostUnpacker();
  installShareableGuestUnpacker();
  installRemoteFunctionUnpacker();
}

/** A function that should be run only on React Native runtime. */
function initializeRNRuntime() {
  registerReportFatalRemoteError();
  setupSerializer();

  if (__DEV__ && globalThis._WORKLETS_BUNDLE_MODE_ENABLED) {
    installLazyBundlePropagation();
    forwardModuleUpdatesToWorkletRuntimes();
  }
}

/** A function that should be run only on Worklet runtimes. */
function initializeWorkletRuntime() {
  if (globalThis._WORKLETS_BUNDLE_MODE_ENABLED) {
    if (__DEV__) {
      silenceHMRWarnings();
    }

    installNetworking();

    if (__DEV__) {
      installLazyBundleLoader();
    }
  }
}

/**
 * A function that should be run on the RN Runtime to configure the UI Runtime
 * with callback bindings.
 */
function installRNBindingsOnUIRuntime() {
  if (!WorkletsModule) {
    throw new Error(
      '[Worklets] Worklets are trying to initialize the UI runtime without a valid WorkletsModule'
    );
  }

  const runtimeBoundCapturableConsole =
    globalThis._WORKLETS_BUNDLE_MODE_ENABLED && !__DEV__
      ? null
      : getMemorySafeCapturableConsole();

  const lazyBundleRegistrar = makeLazyBundleRegistrar();
  const lazyBundleRegistry = getLazyBundleRegistry();

  runOnUISync(() => {
    'worklet';
    if (!globalThis._WORKLETS_BUNDLE_MODE_ENABLED) {
      setupConsole(runtimeBoundCapturableConsole!);
    } else if (__DEV__) {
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
