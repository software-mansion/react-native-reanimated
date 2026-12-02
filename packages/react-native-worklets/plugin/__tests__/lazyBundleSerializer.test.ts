import baseJSBundle from 'metro/private/DeltaBundler/Serializers/baseJSBundle';

import { wrapLazyBundleSerializer } from '../../bundleMode/lazyBundleSerializer';

jest.mock('metro/private/DeltaBundler/Serializers/baseJSBundle', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    pre: '',
    post: '',
    modules: [
      [3, 'third'],
      [-1, 'first\ncontinued'],
      [2, ''],
    ],
  })),
}));

const options = {
  dev: true,
  modulesOnly: true,
  sourceUrl: 'http://localhost/chunk.bundle//&workletsLazyModules=true',
  sourceMapUrl: 'http://localhost/chunk.map?workletsLazyModules=true',
};

describe('lazy bundle serializer', () => {
  test('sorts modules and preserves their original bundle line offsets', () => {
    const result = wrapLazyBundleSerializer()('entry', [], {}, options);

    expect(JSON.parse(result)).toEqual({
      workletsModules: [
        [-1, 'first\ncontinued', 0],
        [2, '', 2],
        [3, 'third', 2],
      ],
    });
  });

  test.each([
    { dev: false },
    { modulesOnly: false },
    { runModule: true },
    { sourceMapUrl: undefined },
    { sourceMapUrl: 'http://localhost/chunk.map?dev=true' },
  ])('keeps ordinary bundles unchanged for %p', (overrides) => {
    expect(
      wrapLazyBundleSerializer()('entry', [], {}, { ...options, ...overrides })
    ).toBe('first\ncontinued\nthird');
  });

  test('does not propagate the transport marker into nested import URLs', () => {
    wrapLazyBundleSerializer()(
      'entry',
      [],
      {},
      {
        ...options,
        sourceUrl:
          'http://localhost/chunk.bundle//&dev=true&workletsLazyModules=true&lazy=true',
        sourceMapUrl:
          'http://localhost/chunk.map?dev=true&workletsLazyModules=true&lazy=true',
      }
    );

    expect(baseJSBundle).toHaveBeenLastCalledWith(
      'entry',
      [],
      {},
      expect.objectContaining({
        sourceUrl: 'http://localhost/chunk.bundle?dev=true&lazy=true',
        sourceMapUrl: 'http://localhost/chunk.map?dev=true&lazy=true',
      })
    );
  });

  test('preserves a custom serializer and its asynchronous result', async () => {
    const result = { code: 'custom', map: 'custom-map' };
    const customSerializer = jest.fn(() => Promise.resolve(result));
    const preModules: unknown[] = [];
    const graph = {};

    await expect(
      wrapLazyBundleSerializer(customSerializer)(
        'entry',
        preModules,
        graph,
        options
      )
    ).resolves.toBe(result);
    expect(customSerializer).toHaveBeenCalledWith(
      'entry',
      preModules,
      graph,
      options
    );
  });
});
