import { isBundleModeEnabled } from 'react-native-worklets';

import type { RuntimeTestSuite } from '../types';

export const WORKLETS_TEST_SUITES: RuntimeTestSuite[] = [
  // First, because a Worker Runtime of the new instance only reaches the id of
  // an old one by creating every runtime the suites before it created.
  {
    testSuiteName: 'reload',
    importTest: () => {
      require('./tests/reload/oldInstanceValues.test');
    },
    needsRuntimeTestsServer: true,
    disabled: !__DEV__,
  },
  {
    testSuiteName: 'memory',
    importTest: () => {
      require('./tests/memory/createSerializable.test');
      require('./tests/memory/createSerializableTyped.test');
      require('./tests/memory/createSerializableOnUI.test');
      require('./tests/memory/isSerializableRef.test');
      require('./tests/memory/serializableMapping.test');
      require('./tests/memory/retainingSerializable.test');
      require('./tests/memory/crossRuntimeCycle.test');
      require('./tests/memory/retainingSerializableConcurrency.test');
      require('./tests/memory/synchronizable.test');
      require('./tests/memory/customSerializable.test');
      require('./tests/memory/hybridObjectSupport.test');
      require('./tests/memory/shareable.test');
      require('./tests/memory/runtimeAddressReuse.test');
      require('./tests/memory/shareableHostReuse.test');
      require('./tests/memory/destroyedRuntimeCleanup.test');
      require('./tests/memory/staleRemoteFunction.test');
    },
  },
  {
    testSuiteName: 'runtimes',
    importTest: () => {
      __DEV__ && require('./tests/runtimes/errorTraces.test');
      __DEV__ && require('./tests/runtimes/loggingFromWorkletRuntime.test');
      require('./tests/runtimes/createWorkletRuntime.test');
      require('./tests/runtimes/runtimeWithoutQueue.test');
      require('./tests/runtimes/abortWorkletRuntime.test');
      require('./tests/runtimes/getCurrentThreadId.test');
      require('./tests/runtimes/scheduleOnRN.test');
      require('./tests/runtimes/runOnUISync.test');
      require('./tests/runtimes/runOnRNSync.test');
      require('./tests/runtimes/scheduleOnRuntime.test');
      require('./tests/runtimes/scheduleOnUI.test');
      require('./tests/runtimes/runOnRuntimeSync.test');
      require('./tests/runtimes/runOnUIAsync.test');
      require('./tests/runtimes/runOnRuntimeAsync.test');
      require('./tests/runtimes/runOnRuntimeAsyncWithId.test');
      require('./tests/runtimes/runOnRuntimeSyncWithId.test');
      require('./tests/runtimes/scheduleOnRuntimeWithId.test');
      require('./tests/runtimes/microtaskDrains.test');
      require('./tests/runtimes/reentrantModuleLoad.test');
      require('./tests/runtimes/microtaskErrors.test');
      require('./tests/runtimes/deserializationErrors.test');
      require('./tests/runtimes/nativeErrorBoundaries.test');
      require('./tests/runtimes/weakRef.test');
      require('./tests/runtimes/performanceNow.test');
      require('./tests/runtimes/syncCallCrossRuntimeError.test');
    },
  },
  {
    testSuiteName: 'bundle mode core',
    importTest: () => {
      require('./tests/runtimes/reactNativeImportShim.test');
      require('./tests/runtimes/lazyImport.test');
      require('./tests/runtimes/lazyChunkWorklets.test');
    },
    // The shims these tests assert on are only active in __DEV__, so the suite
    // stays out of Release builds until Bundle Mode supports them there.
    disabled: !isBundleModeEnabled() || !__DEV__,
  },
  {
    testSuiteName: 'networking',
    importTest: () => {
      require('./tests/networking/api.test');
      require('./tests/networking/xhr.test');
      require('./tests/networking/fetch.test');
      require('./tests/networking/websocket.test');
    },
    disabled: !isBundleModeEnabled(),
  },
  {
    testSuiteName: 'run loop',
    importTest: () => {
      require('./tests/runLoop/requestAnimationFrame.test');
      require('./tests/runLoop/requestAnimationFrameVSync.test');
      require('./tests/runLoop/cancelAnimationFrame.test');
      require('./tests/runLoop/setTimeout.test');
      require('./tests/runLoop/timerErrors.test');
      require('./tests/runLoop/clearTimeout.test');
      require('./tests/runLoop/setImmediate.test');
      require('./tests/runLoop/clearImmediate.test');
      require('./tests/runLoop/setInterval.test');
      require('./tests/runLoop/clearInterval.test');
      require('./tests/runLoop/queueMicrotask.test');
      require('./tests/runLoop/executionOrder.test');
      require('./tests/runLoop/finalizers.test');
      require('./tests/runLoop/headlessTask.test');
      require('./tests/runLoop/idleRuntime.test');
      require('./tests/runLoop/idleFrames.test');
    },
  },
  {
    testSuiteName: 'babel plugin',
    importTest: () => {
      require('./tests/plugin/closures.test');
      require('./tests/plugin/closureFree.test');
      require('./tests/plugin/fileWorkletization.test');
      require('./tests/plugin/jsxInWorklets.test');
      require('./tests/plugin/recursion.test');
      require('./tests/plugin/versionMismatch.test');
      require('./tests/plugin/workletClasses.test');
    },
  },
];
