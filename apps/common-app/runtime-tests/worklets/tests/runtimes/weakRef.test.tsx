import type { WorkletRuntime } from 'react-native-worklets';
import {
  createWorkletRuntime,
  runOnRuntimeAsyncWithId,
  runOnRuntimeSyncWithId,
  UIRuntimeId,
} from 'react-native-worklets';

import {
  describe,
  expect,
  useWorkletRuntimes,
  test,
} from '../../../ReJest/RuntimeTestsApi';

describe('WeakRef on Worklet Runtime', () => {
  let workletRuntime!: WorkletRuntime;
  useWorkletRuntimes(1, (runtimes) => {
    [workletRuntime] = runtimes;
  });
  const runtimes = [
    {
      name: 'UI',
      getRuntimeId: () => UIRuntimeId,
    },
    {
      name: 'Worker',
      getRuntimeId: () => workletRuntime.runtimeId,
    },
  ];

  runtimes.forEach(({ name, getRuntimeId }) => {
    test(`is available on ${name} Runtime`, async () => {
      const isWeakRefAvailable = await runOnRuntimeAsyncWithId(
        getRuntimeId(),
        () => {
          'worklet';
          return typeof WeakRef === 'function';
        }
      );

      expect(isWeakRefAvailable).toBe(true);
    });

    test(`releases targets on ${name} Runtime after draining microtasks`, async () => {
      await runOnRuntimeAsyncWithId(getRuntimeId(), () => {
        'worklet';
        const target = {};
        globalThis.weakRefTestTarget = target;
        globalThis.weakRefTest = new WeakRef(target);
      });

      const isTargetKeptDuringJob = await runOnRuntimeAsyncWithId(
        getRuntimeId(),
        () => {
          'worklet';
          const wasAlive = globalThis.weakRefTest?.deref() !== undefined;
          delete globalThis.weakRefTestTarget;
          globalThis.gc!();
          return wasAlive && globalThis.weakRefTest?.deref() !== undefined;
        }
      );
      expect(isTargetKeptDuringJob).toBe(true);

      const wasTargetCollected = await runOnRuntimeAsyncWithId(
        getRuntimeId(),
        () => {
          'worklet';
          globalThis.gc!();
          const wasCollected = globalThis.weakRefTest?.deref() === undefined;
          delete globalThis.weakRefTest;
          return wasCollected;
        }
      );

      expect(wasTargetCollected).toBe(true);
    });
  });

  test('is unavailable on a Worker Runtime with the event loop disabled', async () => {
    const runtime = createWorkletRuntime({
      name: 'weak-ref-without-event-loop',
      enableEventLoop: false,
    });

    const isWeakRefAvailable = await runOnRuntimeAsyncWithId(
      runtime.runtimeId,
      () => {
        'worklet';
        return typeof WeakRef === 'function';
      }
    );

    expect(isWeakRefAvailable).toBe(false);
  });
});

declare global {
  var weakRefTest: WeakRef<object> | undefined;
  var weakRefTestTarget: object | undefined;
}
