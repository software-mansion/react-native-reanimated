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
