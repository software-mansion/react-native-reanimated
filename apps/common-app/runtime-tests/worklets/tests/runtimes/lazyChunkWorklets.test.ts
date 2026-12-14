import {
  abortWorkletRuntime,
  createWorkletRuntime,
  RuntimeKind,
  runOnRuntimeSync,
  runOnUISync,
  scheduleOnRuntime,
} from 'react-native-worklets';
import type { WorkletRuntime } from 'react-native-worklets';

import {
  afterEach,
  createTestValue,
  describe,
  expect,
  test,
  wait,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';
import { dispatchWorklet } from '../runLoop/dispatchWorklet';

function importLazyWorkletModule() {
  return import('../../../../../fabric-example/runtime-tests/lazyWorkletModule');
}

function importLazyAbortedRuntimeWorkletModule() {
  return import('../../../../../fabric-example/runtime-tests/lazyAbortedRuntimeWorkletModule');
}

function importLazyNoLockingWorkletModule() {
  return import('../../../../../fabric-example/runtime-tests/lazyNoLockingWorkletModule');
}

function getWorkletModuleId(worklet: unknown) {
  const { __moduleId, __workletHash } = worklet as {
    __moduleId?: number | string;
    __workletHash: number;
  };
  return __moduleId ?? __workletHash;
}

function resolveWorkletOnCurrentRuntime(moduleId: number | string) {
  'worklet';
  try {
    const worklet = (
      globalThis as unknown as {
        __valueUnpacker: (objectToUnpack: object) => unknown;
      }
    ).__valueUnpacker({ __moduleId: moduleId }) as () => unknown;
    worklet();
    return 'resolved';
  } catch (error) {
    return (error as Error).message;
  }
}

async function collectGarbage() {
  for (let i = 0; i < 3; i++) {
    globalThis.gc?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const DESTRUCTION_TIMEOUT_MS = 5000;
const createdRuntimeIds: number[] = [];
const COLLECTION_RETRY_DELAY_MS = 20;

type QueuelessConfig = 'queue: null' | 'useDefaultQueue: false';

const queuelessVariants: Record<
  QueuelessConfig,
  {
    createRuntime: (name: string) => WorkletRuntime;
    loadWorklet: () => Promise<(label: string) => string>;
    expectedLabel: string;
  }
> = {
  'queue: null': {
    createRuntime: (name) =>
      trackRuntime(createWorkletRuntime({ name, queue: null })),
    loadWorklet: async () =>
      (
        await import('../../../../../fabric-example/runtime-tests/lazyQueuelessWorkletModuleNullQueue')
      ).describeNullQueueRuntime,
    expectedLabel: 'null-queue',
  },
  'useDefaultQueue: false': {
    createRuntime: (name) =>
      trackRuntime(createWorkletRuntime({ name, useDefaultQueue: false })),
    loadWorklet: async () =>
      (
        await import('../../../../../fabric-example/runtime-tests/lazyQueuelessWorkletModuleNoDefaultQueue')
      ).describeNoDefaultQueueRuntime,
    expectedLabel: 'no-default-queue',
  },
};

const queuelessConfigs = Object.keys(queuelessVariants) as QueuelessConfig[];

describe.skip('worklets from a lazy chunk loaded on the RN Runtime', () => {
  afterEach(destroyCreatedRuntimes);

  test.each([RuntimeKind.UI, RuntimeKind.Worker])(
    'runs the worklet on an existing runtime, runtime: **%s**',
    async (runtimeKind) => {
      const { describeRuntime } = await importLazyWorkletModule();
      const notification = `lazy_chunk_worklet_done_${runtimeKind}`;
      const [result, setResult] = createTestValue<string>('not_run');

      dispatchWorklet(() => {
        'worklet';
        setResult(describeRuntime('lazy'), notification);
      }, runtimeKind);

      await waitForNotification(notification);
      expect(result.value).toBe(`lazy:${runtimeKind}`);
    }
  );

  test('runs the worklet on a Worker Runtime created after the chunk was loaded', async () => {
    const { describeRuntime } = await importLazyWorkletModule();
    const workletRuntime = trackRuntime(
      createWorkletRuntime({
        name: 'lazy chunk test runtime',
      })
    );

    const result = runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      return describeRuntime('lazy');
    });

    expect(result).toBe(`lazy:${RuntimeKind.Worker}`);
  });

  test('runs an initializer defined in the chunk on a Worker Runtime created after the chunk was loaded', async () => {
    const { initializeLazyRuntime } = await importLazyWorkletModule();
    const workletRuntime = trackRuntime(
      createWorkletRuntime({
        name: 'lazy chunk initializer test runtime',
        initializer: initializeLazyRuntime,
      })
    );

    const initializerRanOn = runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      return (globalThis as Record<string, unknown>)
        .__lazyInitializerRanOn as RuntimeKind;
    });

    expect(initializerRanOn).toBe(RuntimeKind.Worker);
  });

  test('ignores the return value of an initializer defined in the chunk on a Worker Runtime created after the chunk was loaded', async () => {
    const { initializeLazyRuntimeWithUncloneableResult } =
      await importLazyWorkletModule();
    const workletRuntime = trackRuntime(
      createWorkletRuntime({
        name: 'lazy chunk initializer with a result test runtime',
        initializer: initializeLazyRuntimeWithUncloneableResult,
      })
    );

    const initializerRanOn = runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      return (globalThis as Record<string, unknown>)
        .__lazyInitializerWithResultRanOn as RuntimeKind;
    });

    expect(initializerRanOn).toBe(RuntimeKind.Worker);
  });
});

describe.skip('lazy chunks on a Worker Runtime without a queue', () => {
  afterEach(destroyCreatedRuntimes);

  test.each(queuelessConfigs)(
    'a runtime without a queue does not receive chunks loaded after it was created, config: **%s**',
    async (config) => {
      const { createRuntime, loadWorklet } = queuelessVariants[config];
      const workletRuntime = createRuntime(
        `queueless runtime created before the chunk, ${config}`
      );
      const moduleId = getWorkletModuleId(await loadWorklet());

      const result = runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return resolveWorkletOnCurrentRuntime(moduleId);
      });

      expect(result).toInclude(
        `Unable to resolve worklet from module ${moduleId}`
      );
    }
  );

  test.each(queuelessConfigs)(
    'a runtime without a queue evaluates chunks loaded before it was created, config: **%s**',
    async (config) => {
      const { createRuntime, loadWorklet, expectedLabel } =
        queuelessVariants[config];
      const lazyWorklet = await loadWorklet();
      const workletRuntime = createRuntime(
        `queueless runtime created after the chunk, ${config}`
      );

      const result = runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return lazyWorklet('lazy');
      });

      expect(result).toBe(`lazy:${expectedLabel}:${RuntimeKind.Worker}`);
    }
  );
});

describe.skip('lazy chunks on a Worker Runtime without locking', () => {
  afterEach(destroyCreatedRuntimes);

  test('a runtime without locking does not receive chunks loaded after it was created', async () => {
    const workletRuntime = trackRuntime(
      createWorkletRuntime({
        name: 'runtime without locking created before the chunk',
        enableLocking: false,
      })
    );
    const moduleId = getWorkletModuleId(
      (await importLazyNoLockingWorkletModule()).describeNoLockingRuntime
    );
    const notification = 'no_locking_runtime_before_chunk_done';
    const [result, setResult] = createTestValue<string>('not_run');

    scheduleOnRuntime(workletRuntime, () => {
      'worklet';
      setResult(resolveWorkletOnCurrentRuntime(moduleId), notification);
    });

    await waitForNotification(notification);
    expect(result.value).toInclude(
      `Unable to resolve worklet from module ${moduleId}`
    );
  });

  test('a runtime without locking evaluates chunks loaded before it was created', async () => {
    const { describeNoLockingRuntime } =
      await importLazyNoLockingWorkletModule();
    const workletRuntime = trackRuntime(
      createWorkletRuntime({
        name: 'runtime without locking created after the chunk',
        enableLocking: false,
      })
    );
    const notification = 'no_locking_runtime_after_chunk_done';
    const [result, setResult] = createTestValue<string>('not_run');

    scheduleOnRuntime(workletRuntime, () => {
      'worklet';
      setResult(describeNoLockingRuntime('lazy'), notification);
    });

    await waitForNotification(notification);
    expect(result.value).toBe(`lazy:no-locking:${RuntimeKind.Worker}`);
  });
});

describe.skip('lazy chunks and an aborted Worker Runtime', () => {
  afterEach(destroyCreatedRuntimes);

  test('import() resolves after a Worker Runtime registered for lazy chunks was aborted', async () => {
    const workletRuntime = trackRuntime(
      createWorkletRuntime({
        name: 'aborted runtime registered for lazy chunks',
        abortable: true,
      })
    );
    expect(abortWorkletRuntime(workletRuntime.runtimeId)).toBe(true);

    const imported = await Promise.race([
      importLazyAbortedRuntimeWorkletModule(),
      wait(5000).then(() => undefined),
    ]);
    expect(imported === undefined ? 'timed out' : 'resolved').toBe('resolved');
    if (imported === undefined) {
      return;
    }

    const notification = 'aborted_runtime_chunk_ui_done';
    const [result, setResult] = createTestValue<string>('not_run');
    const { describeAbortedRuntimeChunk } = imported;
    dispatchWorklet(() => {
      'worklet';
      setResult(describeAbortedRuntimeChunk('lazy'), notification);
    }, RuntimeKind.UI);

    await waitForNotification(notification);
    expect(result.value).toBe(`lazy:aborted-runtime-chunk:${RuntimeKind.UI}`);
  });
});

describe.skip('lazy chunks on a Worker Runtime created inside a worklet', () => {
  afterEach(destroyCreatedRuntimes);

  test('receives the chunks loaded before and after it was created', async () => {
    const runtimeId = runOnUISync(() => {
      'worklet';
      const nestedRuntime = createWorkletRuntime({
        name: 'nested runtime created in a worklet',
      });
      (globalThis as Record<string, unknown>).__nestedLazyRuntime =
        nestedRuntime;
      return nestedRuntime.runtimeId;
    });

    try {
      const { describeNestedRuntimeChunk } =
        await import('../../../../../fabric-example/runtime-tests/lazyNestedRuntimeWorkletModule');
      const { describeRuntime } = await importLazyWorkletModule();

      const result = runOnUISync(() => {
        'worklet';
        const nestedRuntime = (globalThis as Record<string, unknown>)
          .__nestedLazyRuntime as WorkletRuntime;
        return runOnRuntimeSync(nestedRuntime, () => {
          'worklet';
          try {
            return `${describeRuntime('before')}|${describeNestedRuntimeChunk('after')}`;
          } catch (error) {
            return (error as Error).message;
          }
        });
      });

      expect(result).toBe(
        `before:${RuntimeKind.Worker}|after:nested-runtime-chunk:${RuntimeKind.Worker}`
      );
    } finally {
      runOnUISync(() => {
        'worklet';
        delete (globalThis as Record<string, unknown>).__nestedLazyRuntime;
      });
      expect(await waitUntilRuntimeIsDestroyed(runtimeId)).toBe(true);
    }
  });
});

function trackRuntime(workletRuntime: WorkletRuntime): WorkletRuntime {
  createdRuntimeIds.push(workletRuntime.runtimeId);
  return workletRuntime;
}

async function destroyCreatedRuntimes() {
  const runtimeIds = createdRuntimeIds.splice(0);
  await collectGarbageOnRNAndUI();
  for (const runtimeId of runtimeIds) {
    expect(await waitUntilRuntimeIsDestroyed(runtimeId)).toBe(true);
  }
}

async function waitUntilRuntimeIsDestroyed(runtimeId: number) {
  const deadline = Date.now() + DESTRUCTION_TIMEOUT_MS;
  for (;;) {
    await collectGarbageOnRNAndUI();
    if (!isRuntimeAlive(runtimeId)) {
      return true;
    }
    if (Date.now() >= deadline) {
      return false;
    }
    await wait(COLLECTION_RETRY_DELAY_MS);
  }
}

async function collectGarbageOnRNAndUI() {
  await collectGarbage();
  runOnUISync(() => {
    'worklet';
    globalThis.gc?.();
  });
}

function isRuntimeAlive(runtimeId: number) {
  const isAlive = globalThis.__workletsModuleProxy.isRuntimeAlive as (
    runtimeId: number
  ) => boolean;
  return isAlive(runtimeId);
}
