import path from 'path';

import { bundleModeMetroConfig, getBundleModeMetroConfig } from '../bundleMode';

describe('bundle mode Metro config', () => {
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

  test('falls back to context resolver when custom resolver is not provided', () => {
    const resolveRequest = jest.fn(() => ({
      filePath: '/context/resolver.js',
      type: 'sourceFile',
    }));
    const context = { resolveRequest };
    const config = getBundleModeMetroConfig({
      resolver: {},
      serializer: {},
      transformer: {},
    });

    expect(
      config.resolver.resolveRequest(context, 'some-package', 'android')
    ).toEqual({
      filePath: '/context/resolver.js',
      type: 'sourceFile',
    });
    expect(resolveRequest).toHaveBeenCalledWith(
      context,
      'some-package',
      'android'
    );
  });

  test('resolves written worklet modules before existing resolver', () => {
    const resolveRequest = jest.fn();
    const config = getBundleModeMetroConfig({
      resolver: {
        resolveRequest,
      },
      serializer: {},
      transformer: {},
    });
    const result = config.resolver.resolveRequest(
      {},
      path.posix.join('react-native-worklets', '.worklets', '1.js'),
      'ios'
    );

    expect(result.type).toBe('sourceFile');
    expect(result.filePath.endsWith(path.join('.worklets', '1.js'))).toBe(true);
    expect(resolveRequest).not.toHaveBeenCalled();
  });

  test('enables virtual modules when the installed Metro resolves metro:inline', () => {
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

  test('maps nested virtual module frames to the original file', async () => {
    const config = getBundleModeMetroConfig({
      resolver: {},
      serializer: {},
      symbolicator: { customizeFrame: () => ({ collapse: true }) },
    });
    const frame = {
      file: 'virtual:/app/Foo.inline-0123456789abcdef.inline-fedcba9876543210.tsx',
    };
    expect(await config.symbolicator.customizeFrame(frame)).toEqual({
      file: '/app/Foo.tsx',
      collapse: true,
    });
  });

  test('restores URL-server paths before Metro generates code frames', async () => {
    const config = getBundleModeMetroConfig({ resolver: {}, serializer: {} });
    expect(
      await config.symbolicator.customizeFrame({
        file: '/[metro-project]/Foo.inline-0123456789abcdef.tsx?virtual=true',
      })
    ).toEqual({ file: '/[metro-project]/Foo.tsx' });
  });

  test('symbolicates refreshed virtual modules using their own Metro maps', async () => {
    const hook = jest.fn();
    const rewrite = jest.fn((url: string) => url.replace('/prefix/', '/'));
    const config = getBundleModeMetroConfig({
      projectRoot: '/repo/app',
      server: { rewriteRequestUrl: rewrite },
      resolver: {},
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

  test('pins the worklets entry point and written worklet modules to their ids', () => {
    const createModuleId =
      bundleModeMetroConfig.serializer.createModuleIdFactory();

    expect(
      createModuleId('/app/node_modules/react-native-worklets/src/index.ts')
    ).toBe(-2);
    expect(
      createModuleId(
        '/app/node_modules/react-native-worklets/.worklets/12345.js'
      )
    ).toBe(12345);
    expect(createModuleId('/app/App.tsx')).toBe(0);
    expect(createModuleId('/app/App.inline-0123456789abcdef.tsx')).toBe(1);
    expect(createModuleId('/app/App.tsx')).toBe(0);
  });
});
