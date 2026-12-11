import { getBundleModeMetroConfig } from '../bundleMode';

const key = Buffer.from('key');

function fakeStore(result: unknown) {
  return {
    name: 'fake',
    get: jest.fn(async () => result),
    set: jest.fn(async () => undefined),
    clear: jest.fn(),
  };
}

function bundleConfig(cacheStores: unknown) {
  return getBundleModeMetroConfig({
    cacheStores,
    resolver: {},
    serializer: {},
    transformer: {},
  });
}

describe('bundle mode cache stores', () => {
  test('treats a hit as a miss when a worklet file is missing', async () => {
    const store = fakeStore({
      dependencies: [{ name: 'react-native-worklets/.worklets/missing-hash.js' }],
    });
    const config = bundleConfig([store]);

    await expect(config.cacheStores[0].get(key)).resolves.toBeNull();
    expect(store.get).toHaveBeenCalledWith(key);
  });

  test('keeps a hit when its worklet files exist', async () => {
    const result = {
      dependencies: [{ name: 'react-native-worklets/.worklets/dummy.md' }],
    };
    const config = bundleConfig([fakeStore(result)]);

    await expect(config.cacheStores[0].get(key)).resolves.toBe(result);
  });

  test('keeps a hit with no worklet dependencies', async () => {
    const result = { dependencies: [{ name: './other-module' }] };
    const config = bundleConfig([fakeStore(result)]);

    await expect(config.cacheStores[0].get(key)).resolves.toBe(result);
  });

  test('passes misses and writes through to the wrapped store', async () => {
    const store = fakeStore(null);
    const config = bundleConfig([store]);
    const value = { dependencies: [] };

    await expect(config.cacheStores[0].get(key)).resolves.toBeNull();
    await config.cacheStores[0].set(key, value);
    expect(store.set).toHaveBeenCalledWith(key, value);
  });

  test('wraps stores returned by a cacheStores function', async () => {
    const store = fakeStore({
      dependencies: [{ name: 'react-native-worklets/.worklets/missing-hash.js' }],
    });
    const cacheStores = jest.fn(() => [store]);
    const config = bundleConfig(cacheStores);
    const stores = config.cacheStores({});

    expect(cacheStores).toHaveBeenCalledWith({});
    await expect(stores[0].get(key)).resolves.toBeNull();
  });
});
