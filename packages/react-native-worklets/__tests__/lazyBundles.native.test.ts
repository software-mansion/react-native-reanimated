import type * as LazyBundles from '../src/bundleMode/lazyBundles';

const CHUNK_PATH = '/chunk.bundle?platform=android';
const CHUNK_BODY = '__d(function () {}, 1000, []);';

type FakeRef = { __fakeRef: unknown };
type OnEvaluated = (errorMessage?: string) => void;
type Propagation = {
  bundlePathAndQuery: string;
  body: string;
  onEvaluated: OnEvaluated;
};

interface Harness {
  loadChunk: (bundlePathAndQuery: string) => Promise<void>;
  propagations: Propagation[];
}

describe('lazy chunk propagation to Worklet Runtimes', () => {
  afterEach(() => {
    jest.resetModules();
  });

  test('hands the chunk to the native module once and resolves when it reports success', async () => {
    const harness = setUp();

    const load = harness.loadChunk(CHUNK_PATH);
    await waitForPropagation(harness);
    harness.propagations[0].onEvaluated();
    await load;

    expect(harness.propagations).toHaveLength(1);
    expect(harness.propagations[0]).toMatchObject({
      bundlePathAndQuery: CHUNK_PATH,
      body: CHUNK_BODY,
    });
  });

  test('rejects with the message that the native module reports', async () => {
    const harness = setUp();

    const load = harness.loadChunk(CHUNK_PATH);
    await waitForPropagation(harness);
    harness.propagations[0].onEvaluated('on the UI Runtime: boom');

    await expect(load).rejects.toThrow(
      `[Worklets] Could not evaluate the bundle "${CHUNK_PATH}" on the UI Runtime: boom`
    );
  });

  test('shares one propagation between concurrent imports of the same chunk', async () => {
    const harness = setUp();

    const first = harness.loadChunk(CHUNK_PATH);
    const second = harness.loadChunk(CHUNK_PATH);
    await waitForPropagation(harness);
    harness.propagations[0].onEvaluated();

    await Promise.all([first, second]);
    expect(harness.propagations).toHaveLength(1);
  });

  test('resolves without propagation when the native module has no lazy chunk support', async () => {
    const harness = setUp();
    delete (
      globalThis as unknown as {
        __workletsModuleProxy: Record<string, unknown>;
      }
    ).__workletsModuleProxy.propagateLazyBundle;

    await harness.loadChunk(CHUNK_PATH);

    expect(harness.propagations).toHaveLength(0);
  });
});

function setUp(): Harness {
  const propagations: Propagation[] = [];
  let lazyBundles!: typeof LazyBundles;

  jest.isolateModules(() => {
    jest.doMock('../src/memory/serializable', () => ({
      createSerializable: (value: unknown) => ({ __fakeRef: value }),
    }));
    jest.doMock('../src/runtimeKind', () => ({
      isWorkletRuntime: () => false,
    }));
    jest.doMock('../src/threads', () => ({ scheduleOnRN: jest.fn() }));
    jest.doMock('react-native/Libraries/Core/Devtools/getDevServer', () => ({
      default: () => ({ url: 'http://localhost:8081/' }),
    }));
    lazyBundles = jest.requireActual('../src/bundleMode/lazyBundles');
  });

  const global = globalThis as unknown as Record<string, unknown>;
  global._WORKLETS_BUNDLE_MODE_ENABLED = true;
  global.__workletsModuleProxy = {
    propagateLazyBundle: (
      bundlePathAndQuery: string,
      body: string,
      onEvaluated: FakeRef
    ) => {
      propagations.push({
        bundlePathAndQuery,
        body,
        onEvaluated: onEvaluated.__fakeRef as OnEvaluated,
      });
    },
  };
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(CHUNK_BODY),
    })
  );
  delete global.__loadBundleAsync;
  global.__loadBundleAsync = () => Promise.resolve();
  lazyBundles.installLazyBundlePropagation();

  return {
    loadChunk: (bundlePathAndQuery) =>
      (global.__loadBundleAsync as (path: string) => Promise<void>)(
        bundlePathAndQuery
      ),
    propagations,
  };
}

async function waitForPropagation(harness: Harness) {
  for (let i = 0; i < 10 && harness.propagations.length === 0; i++) {
    await Promise.resolve();
  }
}
