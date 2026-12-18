import {
  runOnRuntimeAsync,
  runOnRuntimeAsyncWithId,
  runOnRuntimeSync,
  runOnRuntimeSyncWithId,
  scheduleOnRuntime,
  scheduleOnRuntimeWithId,
} from '../src/runtimes';
import { runOnUISync, scheduleOnUI } from '../src/threads';
import type { WorkletRuntime } from '../src/types';
import { WorkletsModule } from '../src/WorkletsModule/NativeWorklets';

jest.mock('../src/memory/serializable', () => ({
  createSerializable: (value: unknown) => {
    if (Array.isArray(value) && value[0] instanceof Error) {
      throw value[0];
    }
    return value;
  },
  makeShareableCloneOnUIRecursive: (value: unknown) => value,
}));

jest.mock('../src/debug/bundleMode', () => ({
  isBundleModeEnabled: () => true,
}));

jest.mock('../src/featureFlags/featureFlags', () => ({
  getStaticFeatureFlag: () => false,
}));

jest.mock('../src/WorkletsModule/NativeWorklets', () => ({
  WorkletsModule: {
    createSerializableArray: (value: unknown) => value,
    scheduleOnUI: jest.fn(),
    runOnUISync: jest.fn(),
    runOnRuntimeSync: jest.fn(),
    runOnRuntimeSyncWithId: jest.fn(),
    scheduleOnRuntime: jest.fn(),
    scheduleOnRuntimeWithId: jest.fn(),
  },
}));

const runtime = { runtimeId: 7 } as WorkletRuntime;

function add(value: number, increment: number): number {
  'worklet';
  return value + increment;
}

describe('native dispatch identity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('dispatches both neighbors before reporting a failed fire-and-forget job', () => {
    const globals = globalThis as unknown as { __DEV__?: boolean };
    const previous = globals.__DEV__;
    globals.__DEV__ = false;
    const pending: (() => void)[] = [];
    const microtask = jest
      .spyOn(globalThis, 'queueMicrotask')
      .mockImplementation((task) => {
        pending.push(task);
      });
    try {
      scheduleOnUI(add, 1, 2);
      scheduleOnUI(() => {}, new Error('failed argument'));
      scheduleOnUI(add, 3, 4);
      expect(pending).toHaveLength(1);
      pending.shift()!();
      expect(WorkletsModule.scheduleOnUI).toHaveBeenCalledWith(
        [add, add],
        [
          [1, 2],
          [3, 4],
        ],
        undefined
      );
      expect(pending).toHaveLength(1);
      expect(pending[0]).toThrow('failed argument');
    } finally {
      microtask.mockRestore();
      globals.__DEV__ = previous;
    }
  });

  test('schedules the original worklet with separate arguments', () => {
    scheduleOnRuntime(runtime, add, 1, 2);
    scheduleOnRuntime(runtime, add, 3, 4);

    const calls = jest.mocked(WorkletsModule.scheduleOnRuntime).mock.calls;
    expect(calls[0][1]).toBe(add);
    expect(calls[1][1]).toBe(add);
    expect(calls[0][2]).toEqual([1, 2]);
    expect(calls[1][2]).toEqual([3, 4]);
  });

  test('omits empty runtime arguments', () => {
    scheduleOnRuntime(runtime, add);
    scheduleOnRuntimeWithId(7, add);

    expect(
      jest.mocked(WorkletsModule.scheduleOnRuntime).mock.calls[0][2]
    ).toBeUndefined();
    expect(
      jest.mocked(WorkletsModule.scheduleOnRuntimeWithId).mock.calls[0][2]
    ).toBeUndefined();
  });

  test('reuses the synchronous runtime dispatcher', () => {
    runOnRuntimeSync(runtime, add, 1, 2);
    runOnRuntimeSync(runtime, add, 3, 4);

    const calls = jest.mocked(WorkletsModule.runOnRuntimeSync).mock.calls;
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][2]).toEqual([add, [1, 2]]);
    expect(calls[1][2]).toEqual([add, [3, 4]]);
  });

  test('reuses the synchronous UI dispatcher', () => {
    runOnUISync(add, 1, 2);
    runOnUISync(add, 3, 4);

    const calls = jest.mocked(WorkletsModule.runOnUISync).mock.calls;
    expect(calls[0][0]).toBe(calls[1][0]);
    expect(calls[0][1]).toEqual([add, [1, 2]]);
    expect(calls[1][1]).toEqual([add, [3, 4]]);
  });

  test('reuses the asynchronous runtime dispatcher', () => {
    void runOnRuntimeAsync(runtime, add, 1, 2);
    void runOnRuntimeAsync(runtime, add, 3, 4);

    const calls = jest.mocked(WorkletsModule.scheduleOnRuntime).mock.calls;
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][2]).toEqual([
      add,
      [1, 2],
      expect.any(Function),
      expect.any(Function),
    ]);
    expect(calls[1][2]).toEqual([
      add,
      [3, 4],
      expect.any(Function),
      expect.any(Function),
    ]);
  });

  test('uses the same identity model for runtime ids', () => {
    scheduleOnRuntimeWithId(7, add, 1, 2);
    scheduleOnRuntimeWithId(7, add, 3, 4);
    runOnRuntimeSyncWithId(7, add, 1, 2);
    runOnRuntimeSyncWithId(7, add, 3, 4);
    void runOnRuntimeAsyncWithId(7, add, 1, 2);
    void runOnRuntimeAsyncWithId(7, add, 3, 4);

    const scheduleCalls = jest.mocked(WorkletsModule.scheduleOnRuntimeWithId)
      .mock.calls;
    expect(scheduleCalls[0][1]).toBe(add);
    expect(scheduleCalls[1][1]).toBe(add);
    expect(scheduleCalls[0][2]).toEqual([1, 2]);
    expect(scheduleCalls[1][2]).toEqual([3, 4]);

    const syncCalls = jest.mocked(WorkletsModule.runOnRuntimeSyncWithId).mock
      .calls;
    expect(syncCalls[0][1]).toBe(syncCalls[1][1]);
    expect(syncCalls[0][2]).toEqual([add, [1, 2]]);
    expect(syncCalls[1][2]).toEqual([add, [3, 4]]);

    const asyncCalls = jest.mocked(WorkletsModule.scheduleOnRuntimeWithId).mock
      .calls;
    expect(asyncCalls[2][1]).toBe(asyncCalls[3][1]);
    expect(asyncCalls[2][2]).toEqual([
      add,
      [1, 2],
      expect.any(Function),
      expect.any(Function),
    ]);
    expect(asyncCalls[3][2]).toEqual([
      add,
      [3, 4],
      expect.any(Function),
      expect.any(Function),
    ]);
  });
});
