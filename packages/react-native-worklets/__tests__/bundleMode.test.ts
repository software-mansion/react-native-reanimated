import { getDefaultConfig, mergeConfig } from '@react-native/metro-config';
import path from 'path';

import { bundleModeMetroConfig, getBundleModeMetroConfig } from '../bundleMode';

describe('bundle mode Metro config', () => {
  test.each([false, true])(
    'enables supported virtual modules from %s',
    (enabled) => {
      const config = getBundleModeMetroConfig({
        resolver: { ['unstable_allowVirtualModules']: enabled },
        serializer: {},
      });
      expect(config.resolver.unstable_allowVirtualModules).toBe(true);
    }
  );

  test('uses existing resolver for non-bundle mode modules', () => {
    const resolveRequest = jest.fn(() => ({
      filePath: '/custom/resolver.js',
      type: 'sourceFile',
    }));
    const context = {};
    const config = getBundleModeMetroConfig({
      resolver: {
        resolveRequest,
      },
      serializer: {},
      transformer: {},
    });

    expect(
      config.resolver.resolveRequest(context, 'some-package', 'ios')
    ).toEqual({
      filePath: '/custom/resolver.js',
      type: 'sourceFile',
    });
    expect(resolveRequest).toHaveBeenCalledWith(context, 'some-package', 'ios');
  });

  test('leaves default resolution to Metro', () => {
    const config = getBundleModeMetroConfig({ resolver: {}, serializer: {} });
    expect(config.resolver.resolveRequest).toBeUndefined();
  });

  test('enables virtual modules for both configuration exports', () => {
    const config = getBundleModeMetroConfig({
      resolver: {},
      serializer: {},
      transformer: {},
    });

    expect(config.resolver.unstable_allowVirtualModules).toBe(true);
    expect(bundleModeMetroConfig.resolver.unstable_allowVirtualModules).toBe(
      true
    );
  });

  test.each([
    [
      '/app/Foo.inline-0123456789abcdef.tsx',
      '/app/Foo.inline-0123456789abcdef.tsx',
    ],
    [
      '/[metro-project]/Foo.inline-0123456789abcdef.tsx?virtual=true',
      '/[metro-project]/Foo.tsx',
    ],
    [
      'virtual:/app/Foo.inline-0123456789abcdef.tsx?virtual=true',
      '/app/Foo.tsx',
    ],
  ])('only rewrites marked virtual frames for %s', async (file, expected) => {
    const config = getBundleModeMetroConfig({ serializer: {} });
    const frame = { file };
    const custom = await config.symbolicator.customizeFrame(frame);
    expect({ ...frame, ...custom }).toEqual({ file: expected });
    expect(
      await bundleModeMetroConfig.symbolicator.customizeStack([frame])
    ).toEqual([{ file: expected }]);
  });

  test('maps nested virtual module frames to the original file', async () => {
    const customizeFrame = jest.fn(() => ({ collapse: true }));
    const config = getBundleModeMetroConfig({
      resolver: {},
      serializer: {},
      symbolicator: { customizeFrame },
    });
    const frame = {
      file: 'virtual:/app/Foo.inline-0123456789abcdef.inline-fedcba9876543210.tsx',
    };
    expect(await config.symbolicator.customizeFrame(frame)).toEqual({
      file: '/app/Foo.tsx',
      collapse: true,
    });
    expect(customizeFrame).toHaveBeenCalledWith({ file: '/app/Foo.tsx' });
  });

  test('symbolicates refreshed virtual modules using their own Metro maps', async () => {
    const hook = jest.fn();
    const rewrite = jest.fn((url: string) => url.replace('/prefix/', '/'));
    const config = getBundleModeMetroConfig({
      projectRoot: '/repo/app',
      server: { rewriteRequestUrl: rewrite },
      resolver: { ['unstable_allowVirtualModules']: false },
      serializer: { experimentalSerializerHook: hook },
      symbolicator: { customizeFrame: () => ({ collapse: true }) },
    });
    const name = 'Foo bar.inline-0123456789abcdef.tsx';
    const file = 'virtual:/repo/shared/' + name;
    const url =
      'http://localhost/prefix/shared/' +
      encodeURIComponent(name) +
      '.bundle?platform=ios&virtual=true&modulesOnly=true';
    const graph = { transformOptions: { platform: 'ios', dev: true } };
    const data = { map: { mappings: ';EAGE', names: [] } };
    const output = [{ type: 'js/module', data }];
    const delta = {
      added: new Map([[file, { output }]]),
      modified: new Map(),
      deleted: new Set(),
    };
    config.serializer.experimentalSerializerHook(graph, delta);
    expect(hook).toHaveBeenCalledWith(graph, delta);
    const frame = {
      file: config.server.rewriteRequestUrl(url),
      lineNumber: 2,
      column: 3,
    };
    expect(rewrite).toHaveBeenCalledWith(url);
    expect(frame.file).not.toMatch(/^http/);
    expect(await config.symbolicator.customizeFrame(frame)).toEqual({
      file: '/repo/shared/Foo bar.tsx',
      lineNumber: 4,
      column: 2,
      collapse: true,
    });
    const original = url.replace('/prefix/', '/');
    expect(
      await config.symbolicator.customizeFrame({ ...frame, column: null })
    ).toEqual({
      file: original,
      collapse: true,
    });
    expect(
      await config.symbolicator.customizeFrame({
        ...frame,
        file: frame.file.replace('ios', 'android'),
      })
    ).toEqual({
      file: original.replace('ios', 'android'),
      collapse: true,
    });
    config.serializer.experimentalSerializerHook(graph, {
      added: new Map(),
      modified: new Map(),
      deleted: new Set([file]),
    });
    expect(await config.symbolicator.customizeFrame(frame)).toEqual({
      file: original,
      collapse: true,
    });
    const regular = 'http://localhost/prefix/App.tsx.bundle?modulesOnly=true';
    expect(config.server.rewriteRequestUrl(regular)).toBe(
      regular.replace('/prefix/', '/')
    );
  });

  test('preserves React Native frame collapsing in the deprecated config', async () => {
    const defaults = getDefaultConfig('/repo/app');
    const config = mergeConfig(defaults, bundleModeMetroConfig);
    expect(config.symbolicator.customizeFrame).toBe(
      defaults.symbolicator.customizeFrame
    );
    expect(
      await config.symbolicator.customizeFrame({
        file: '/repo/node_modules/react-native/Libraries/Core/ExceptionsManager.js',
      })
    ).toEqual({ collapse: true });
  });

  test.each([undefined, '/repo'])(
    'uses the merged project and server roots with server root %s',
    async (serverRoot) => {
      const defaults = getDefaultConfig('/repo/app');
      const server = { ...defaults.server };
      if (serverRoot) {
        server['unstable_serverRoot'] = serverRoot;
      }
      const config = mergeConfig(defaults, { server }, bundleModeMetroConfig);
      const name = 'Foo.inline-0123456789abcdef.tsx';
      const pathname = serverRoot ? 'app/' + name : name;
      registerRefreshMap(config, '/repo/app/' + name, false, 'AACA');
      const file = config.server.rewriteRequestUrl(
        `http://localhost/${pathname}.bundle?platform=ios&virtual=true&modulesOnly=true`
      );
      const frame = { file, lineNumber: 1, column: 0 };
      expect(await config.symbolicator.customizeStack([frame], {})).toEqual([
        { file: '/repo/app/Foo.tsx', lineNumber: 2, column: 0 },
      ]);
    }
  );

  test.each([
    ['projectRoot', { projectRoot: '/repo/my app' }],
    ['server root', { server: { ['unstable_serverRoot']: '/repo/my app' } }],
  ])(
    'finds the map when an override after the deprecated config changes the %s',
    async (_, override) => {
      const config = mergeConfig(
        getDefaultConfig('/repo'),
        bundleModeMetroConfig,
        override
      );
      const name = 'Foo.inline-0123456789abcdef.tsx';
      registerRefreshMap(config, `/repo/my app/src/${name}`, false, 'AACA');
      const customize = async (pathname: string, query = '') => {
        const url = `http://localhost/${pathname}.bundle?platform=ios&virtual=true&modulesOnly=true${query}`;
        const frame = {
          file: config.server.rewriteRequestUrl(url),
          lineNumber: 1,
          column: 0,
        };
        const [mapped] = await config.symbolicator.customizeStack([frame], {});
        return { mapped, unmapped: { ...frame, file: url } };
      };

      expect((await customize(`src/${name}`)).mapped).toEqual({
        file: '/repo/my app/src/Foo.tsx',
        lineNumber: 2,
        column: 0,
      });
      const minified = await customize(`src/${name}`, '&minify=true');
      expect(minified.mapped).toEqual(minified.unmapped);

      registerRefreshMap(config, `/repo/other/src/${name}`, false, 'AAEA');
      const ambiguous = await customize(`src/${name}`);
      expect(ambiguous.mapped).toEqual(ambiguous.unmapped);
    }
  );

  test('separates maps for minified and unminified refresh graphs', async () => {
    const config = getBundleModeMetroConfig({
      projectRoot: '/repo/app',
      resolver: { ['unstable_allowVirtualModules']: false },
      serializer: {},
    });
    const name = 'Foo.inline-0123456789abcdef.tsx';
    registerRefreshMap(config, '/repo/app/' + name, false, 'AACA');
    registerRefreshMap(config, '/repo/app/' + name, true, 'AAEA');
    for (const [query, lineNumber] of [
      ['', 2],
      ['&minify=false', 2],
      ['&minify=0', 2],
      ['&minify=true', 3],
      ['&minify=1', 3],
    ] as const) {
      const file = config.server.rewriteRequestUrl(
        `http://localhost/${name}.bundle?platform=ios&virtual=true&modulesOnly=true${query}`
      );
      expect(
        await config.symbolicator.customizeFrame({
          file,
          lineNumber: 1,
          column: 0,
        })
      ).toEqual({
        file: '/repo/app/Foo.tsx',
        lineNumber,
        column: 0,
      });
    }
  });

  test.each(['current', 'deprecated'])(
    'retains a shared virtual map until both graphs drop it with the %s config',
    async (variant) => {
      const config =
        variant === 'deprecated'
          ? bundleModeMetroConfig
          : getBundleModeMetroConfig({
              projectRoot: process.cwd(),
              resolver: {},
              serializer: {},
            });
      const name = 'Shared.inline-0123456789abcdef.js';
      const file = 'virtual:' + path.resolve(name);
      const url = `http://localhost/${name}.bundle?platform=ios&virtual=true&modulesOnly=1`;
      const first = { transformOptions: { platform: 'ios', dev: true } };
      const second = { ...first };
      const output = [
        { type: 'js/module', data: { map: { mappings: 'AACA', names: [] } } },
      ];
      const update = config.serializer.experimentalSerializerHook;
      const add = {
        added: new Map([[file, { output }]]),
        modified: new Map(),
        deleted: new Set(),
      };
      const remove = {
        added: new Map(),
        modified: new Map(),
        deleted: new Set([file]),
      };
      update(first, add);
      update(second, add);
      update(first, remove);
      const frame = {
        file: config.server.rewriteRequestUrl(url),
        lineNumber: 1,
        column: 0,
      };
      expect(frame.file).not.toMatch(/^http/);
      const customize = async () =>
        variant === 'deprecated'
          ? (await config.symbolicator.customizeStack([frame]))[0]
          : { ...frame, ...(await config.symbolicator.customizeFrame(frame)) };
      expect(await customize()).toEqual({
        file: path.resolve('Shared.js'),
        lineNumber: 2,
        column: 0,
      });
      update(second, remove);
      expect(await customize()).toEqual({ ...frame, file: url });
    }
  );

  test('keeps existing polyfills and appends the prepareBundleMode polyfill', () => {
    const config = getBundleModeMetroConfig({
      resolver: {},
      serializer: { polyfillModuleNames: ['/custom/polyfill.js'] },
      transformer: {},
    });

    expect(config.serializer.polyfillModuleNames).toHaveLength(2);
    expect(config.serializer.polyfillModuleNames[0]).toBe(
      '/custom/polyfill.js'
    );
    expect(
      config.serializer.polyfillModuleNames[1].endsWith(
        path.join('bundleMode', 'polyfills', 'prepareBundleMode.js')
      )
    ).toBe(true);
  });

  test('assigns a positive ID even when the first module is a worklet', () => {
    const { serializer } = getBundleModeMetroConfig({
      serializer: {},
      resolver: {},
    });
    const createModuleId = serializer.createModuleIdFactory();
    const file = 'virtual:/app/App.inline-0123456789abcdef.tsx';
    expect(createModuleId(file)).toBe(1);
    expect(createModuleId('virtual:/app/App.inline-fedcba9876543210.tsx')).toBe(
      2
    );
    expect(createModuleId(file)).toBe(1);
  });

  test('pins the worklets entry point and assigns sequential IDs to virtual modules', () => {
    const createModuleId =
      bundleModeMetroConfig.serializer.createModuleIdFactory();

    expect(
      createModuleId('/app/node_modules/react-native-worklets/src/index.ts')
    ).toBe(-2);
    expect(
      createModuleId(
        '/app/node_modules/react-native-worklets/lib/module/index.js'
      )
    ).toBe(-2);
    expect(createModuleId('/app/App.tsx')).toBe(1);
    expect(createModuleId('virtual:/app/App.inline-0123456789abcdef.tsx')).toBe(
      2
    );
    expect(createModuleId('/app/App.tsx')).toBe(1);
  });
});

function registerRefreshMap(
  config: typeof bundleModeMetroConfig,
  file: string,
  minify: boolean,
  mappings: string
) {
  const graph = { transformOptions: { platform: 'ios', dev: true, minify } };
  const output = [
    { type: 'js/module', data: { map: { mappings, names: [] } } },
  ];
  config.serializer.experimentalSerializerHook(graph, {
    added: new Map([['virtual:' + file, { output }]]),
    modified: new Map(),
    deleted: new Set(),
  });
}
