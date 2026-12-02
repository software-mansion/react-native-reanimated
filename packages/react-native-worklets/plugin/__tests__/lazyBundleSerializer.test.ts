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
    { sourceUrl: undefined, sourceMapUrl: undefined },
    {
      sourceUrl: undefined,
      sourceMapUrl: 'http://localhost/chunk.map?dev=true',
    },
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
        sourceUrl: 'http://localhost/chunk.bundle//&dev=true&lazy=true',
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
    expect(customSerializer).toHaveBeenCalledWith('entry', preModules, graph, {
      ...options,
      sourceUrl: 'http://localhost/chunk.bundle',
      sourceMapUrl: 'http://localhost/chunk.map',
    });
  });

  test.each([
    [
      'chunk.map//&dev=true&workletsLazyModules=true#map',
      'chunk.map//&dev=true#map',
    ],
    [
      'chunk.map?dev=true&workletsLazyModules=true#//&map',
      'chunk.map?dev=true#//&map',
    ],
    ['/chunk.map?dev=true', '/chunk.map?dev=true'],
    [
      'chunk.map?workletsLazyModules=true&dev=true#map',
      'chunk.map?dev=true#map',
    ],
    ['//host/chunk.map?workletsLazyModules=true', '//host/chunk.map'],
    [
      'chunk.map?workletsLazyModules=true&workletsLazyModules=true',
      'chunk.map',
    ],
    [
      'chunk.map#?workletsLazyModules=true',
      'chunk.map#?workletsLazyModules=true',
    ],
  ])('supports custom serializer URL %s', (sourceMapUrl, expected) => {
    const serializer = jest.fn(() => 'custom');
    expect(
      wrapLazyBundleSerializer(serializer)(
        'entry',
        [],
        {},
        {
          ...options,
          sourceUrl: undefined,
          sourceMapUrl,
        }
      )
    ).toBe('custom');
    expect(serializer.mock.calls[0][3].sourceMapUrl).toBe(expected);
  });

  test('matches real Metro module line offsets', () => {
    const { entryPoint, preModules, graph, options: realOptions } = fixture();
    jest.mocked(baseJSBundle).mockImplementationOnce(realBaseJSBundle);
    const result = JSON.parse(
      wrapLazyBundleSerializer()(entryPoint, preModules, graph, {
        ...realOptions,
        sourceMapUrl: `${realOptions.sourceMapUrl}&workletsLazyModules=true`,
      })
    ) as { workletsModules: [number, string, number][] };
    const bundle = realBaseJSBundle(entryPoint, preModules, graph, realOptions);
    const lines = realBundleToString(bundle).code.split('\n');
    expect(result.workletsModules.length).toBe(2);
    for (const [, code, line] of result.workletsModules) {
      expect(lines.slice(line, line + code.split('\n').length).join('\n')).toBe(
        code
      );
    }
  });

  test.each([true, false])('builds a real plain bundle with dev=%s', (dev) => {
    const { entryPoint, preModules, graph, options: realOptions } = fixture();
    const plainOptions = {
      ...realOptions,
      dev,
      modulesOnly: false,
      runModule: true,
    };
    jest.mocked(baseJSBundle).mockImplementationOnce(realBaseJSBundle);
    const result = wrapLazyBundleSerializer()(
      entryPoint,
      preModules,
      graph,
      plainOptions
    );
    expect(result).toBe(
      realBundleToString(
        realBaseJSBundle(entryPoint, preModules, graph, plainOptions)
      ).code
    );
    expect(result).toContain('globalThis.preloaded = true;');
    expect(result).toContain('__r(1);');
  });

  test('keeps real custom-serializer nested import paths marker-free', () => {
    const { entryPoint, preModules, graph, options: realOptions } = fixture();
    const serializer = (...args: Parameters<typeof realBaseJSBundle>) =>
      realBundleToString(realBaseJSBundle(...args)).code;
    const result = wrapLazyBundleSerializer(serializer)(
      entryPoint,
      preModules,
      graph,
      {
        ...realOptions,
        sourceUrl: `${realOptions.sourceUrl}&workletsLazyModules=true`,
        sourceMapUrl: `${realOptions.sourceMapUrl}&workletsLazyModules=true`,
      }
    );
    expect(result).toContain('/nested.js.bundle?');
    expect(result).not.toContain('workletsLazyModules');
    expect(result).toBe(serializer(entryPoint, preModules, graph, realOptions));
  });
});

const realBaseJSBundle = jest.requireActual<{ default: typeof baseJSBundle }>(
  'metro/private/DeltaBundler/Serializers/baseJSBundle'
).default;
const realBundleToString = jest.requireActual<{
  default: (bundle: ReturnType<typeof baseJSBundle>) => { code: string };
}>('metro/private/lib/bundleToString').default;

function fixture() {
  const entryPoint = '/app/entry.js';
  const entry = {
    path: entryPoint,
    dependencies: new Map([
      [
        'nested',
        {
          absolutePath: '/app/nested.js',
          data: { data: { asyncType: 'async' } },
        },
      ],
    ]),
    output: [
      {
        type: 'js/module',
        data: {
          code: '__d(function() {\nreturn 1;\n});',
          lineCount: 3,
          map: [],
        },
      },
    ],
  };
  const second = {
    path: '/app/second.js',
    dependencies: new Map(),
    output: [
      {
        type: 'js/module',
        data: { code: '__d(function() {});', lineCount: 1, map: [] },
      },
    ],
  };
  const preModules = [
    {
      path: '/app/pre.js',
      dependencies: new Map(),
      output: [
        {
          type: 'js/script',
          data: { code: 'globalThis.preloaded = true;', lineCount: 1, map: [] },
        },
      ],
    },
  ];
  return {
    entryPoint,
    preModules,
    graph: {
      dependencies: new Map([
        [second.path, second],
        [entry.path, entry],
      ]),
      transformOptions: { platform: 'android' },
    },
    options: {
      dev: true,
      modulesOnly: true,
      runModule: false,
      includeAsyncPaths: true,
      sourceUrl: 'http://localhost/entry.bundle?dev=true',
      sourceMapUrl: 'http://localhost/entry.map?dev=true',
      projectRoot: '/app',
      serverRoot: '/app',
      createModuleId: (path: string) =>
        path === entryPoint ? 1 : path === second.path ? 2 : 3,
      processModuleFilter: () => true,
      runBeforeMainModule: [],
      getRunModuleStatement: (id: number) => `__r(${id});`,
    },
  };
}
