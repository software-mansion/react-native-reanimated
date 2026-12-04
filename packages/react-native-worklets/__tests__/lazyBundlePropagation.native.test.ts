import type * as LazyBundles from '../src/bundleMode/lazyBundles';

const UI_RUNTIME_ID = 2;
const CHUNK_PATH = '/chunk.bundle?platform=android';
const CHUNK_BODY = '__d(function () {}, 1000, []);';

type FakeRef = { __fakeRef: unknown };
type ScheduledCall = { runtimeId: number; job: FakeRef };

interface Harness {
  loadChunk: (bundlePathAndQuery: string) => Promise<void>;
  registerWorkerRuntime: (runtimeId: number) => void;
  registeredWorkerRuntimeIds: () => number[];
  scheduledCalls: ScheduledCall[];
  serializedJobs: FakeRef[];
  destroy: (runtimeId: number) => void;
}

describe('lazy chunk propagation to Worklet Runtimes', () => {
  afterEach(() => {
    jest.resetModules();
  });

  test('skips Worker Runtimes that were destroyed and forgets them', async () => {
    const harness = setUp();
    harness.registerWorkerRuntime(10);
    harness.registerWorkerRuntime(11);
    harness.registerWorkerRuntime(12);
    harness.destroy(10);
    harness.destroy(12);

    await harness.loadChunk(CHUNK_PATH);

    expect(harness.scheduledCalls.map(({ runtimeId }) => runtimeId)).toEqual([
      UI_RUNTIME_ID,
      11,
    ]);
    expect(harness.registeredWorkerRuntimeIds()).toEqual([11]);
  });

  test('serializes the chunk once for all runtimes', async () => {
    const harness = setUp();
    harness.registerWorkerRuntime(10);
    harness.registerWorkerRuntime(11);

    await harness.loadChunk(CHUNK_PATH);

    expect(harness.serializedJobs).toHaveLength(1);
    expect(harness.scheduledCalls).toHaveLength(3);
    harness.scheduledCalls.forEach(({ job }) => {
      expect(job).toBe(harness.serializedJobs[0]);
    });
  });
});

function setUp(): Harness {
  const aliveRuntimeIds = new Set<number>([UI_RUNTIME_ID]);
  const scheduledCalls: ScheduledCall[] = [];
  const serializedJobs: FakeRef[] = [];
  let lazyBundles!: typeof LazyBundles;

  jest.isolateModules(() => {
    jest.doMock('../src/memory/serializable', () => ({
      createSerializable: (value: unknown) => {
        const ref = { __fakeRef: value };
        if (typeof value === 'function' && '__workletHash' in value) {
          serializedJobs.push(ref);
        }
        return ref;
      },
    }));
    jest.doMock('../src/memory/synchronizable', () => ({
      createSynchronizable: <TValue>(initial: TValue) => {
        let value = initial;
        return {
          getBlocking: () => value,
          setBlocking: (next: TValue | ((previous: TValue) => TValue)) => {
            value =
              typeof next === 'function'
                ? (next as (previous: TValue) => TValue)(value)
                : next;
          },
        };
      },
    }));
    jest.doMock('../src/runtimeKind', () => ({
      isWorkletRuntime: () => false,
      RuntimeKind: { ReactNative: 1, UI: UI_RUNTIME_ID, Worker: 3 },
    }));
    jest.doMock('../src/threads', () => ({ scheduleOnRN: jest.fn() }));
    jest.doMock('../src/WorkletsModule/NativeWorklets', () => ({
      WorkletsModule: {
        isRuntimeAlive: (runtimeId: number) => aliveRuntimeIds.has(runtimeId),
        scheduleOnRuntimeWithId: (
          runtimeId: number,
          job: FakeRef,
          argumentsRef: FakeRef | undefined,
          resolve: FakeRef
        ) => {
          scheduledCalls.push({ runtimeId, job });
          const [onEvaluated] = (argumentsRef?.__fakeRef ?? []) as [
            ((errorMessage?: string) => void)?,
          ];
          (onEvaluated ?? (resolve.__fakeRef as () => void))();
        },
      },
    }));
    jest.doMock('react-native/Libraries/Core/Devtools/getDevServer', () => ({
      default: () => ({ url: 'http://localhost:8081/' }),
    }));
    lazyBundles = jest.requireActual('../src/bundleMode/lazyBundles');
  });

  const global = globalThis as unknown as Record<string, unknown>;
  global._WORKLETS_BUNDLE_MODE_ENABLED = true;
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(CHUNK_BODY),
    })
  );
  global.__loadBundleAsync = () => Promise.resolve();
  lazyBundles.installLazyBundlePropagation();

  return {
    loadChunk: (bundlePathAndQuery) =>
      (global.__loadBundleAsync as (path: string) => Promise<void>)(
        bundlePathAndQuery
      ),
    registerWorkerRuntime: (runtimeId) => {
      aliveRuntimeIds.add(runtimeId);
      lazyBundles.registerWorkerRuntimeForLazyBundles(runtimeId, []);
    },
    registeredWorkerRuntimeIds: () =>
      lazyBundles.getLazyBundleRegistry()!.workerRuntimeIds.getBlocking(),
    scheduledCalls,
    serializedJobs,
    destroy: (runtimeId) => {
      aliveRuntimeIds.delete(runtimeId);
    },
  };
}
