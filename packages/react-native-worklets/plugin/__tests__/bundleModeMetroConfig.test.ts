import {
  bundleModeMetroConfig,
  getBundleModeMetroConfig,
} from '../../bundleMode';

const ORIGINAL_FILE = '/app/src/App.tsx';
const VIRTUAL_FILE = 'virtual:/app/src/App.inline-0123456789abcdef.tsx';

describe('bundle mode customizeFrame', () => {
  const { customizeFrame } = getBundleModeMetroConfig({
    serializer: {},
    resolver: {},
  }).symbolicator;

  test('renames virtual frames and leaves other frames unchanged', async () => {
    await expect(customizeFrame({ file: VIRTUAL_FILE })).resolves.toEqual({
      file: ORIGINAL_FILE,
    });
    await expect(customizeFrame({ file: ORIGINAL_FILE })).resolves.toEqual({});
  });

  test('keeps the fields of an existing customizeFrame', async () => {
    const file = VIRTUAL_FILE;
    const config = getBundleModeMetroConfig({
      serializer: {},
      resolver: {},
      symbolicator: { customizeFrame: () => ({ collapse: true }) },
    });

    await expect(config.symbolicator.customizeFrame({ file })).resolves.toEqual(
      { collapse: true, file: ORIGINAL_FILE }
    );
  });

  test('renames generated worklet frames in customizeStack of the deprecated config', async () => {
    const file = VIRTUAL_FILE;
    const { symbolicator } = bundleModeMetroConfig;

    expect(symbolicator).not.toHaveProperty('customizeFrame');
    await expect(
      symbolicator.customizeStack([
        { file, collapse: false },
        { file: '/app/src/Other.tsx', collapse: true },
      ])
    ).resolves.toEqual([
      { file: ORIGINAL_FILE, collapse: false },
      { file: '/app/src/Other.tsx', collapse: true },
    ]);
  });
});

describe('disableXMLHttpRequest', () => {
  const resolve = (filePath: string) => {
    const config = getBundleModeMetroConfig(
      { serializer: {}, resolver: {} },
      { disableXMLHttpRequest: true }
    );
    const context = {
      resolveRequest: () => ({ type: 'sourceFile', filePath }),
    };
    return config.resolver.resolveRequest(context, './XMLHttpRequest', 'ios');
  };

  test.each([
    '/app/node_modules/react-native-worklets/src/networking/XMLHttpRequest.ts',
    '/app/node_modules/react-native-worklets/lib/module/networking/XMLHttpRequest.js',
    'C:\\app\\node_modules\\react-native-worklets\\src\\networking\\XMLHttpRequest.ts',
  ])('resolves %s to an empty module', (filePath) => {
    expect(resolve(filePath)).toEqual({ type: 'empty' });
  });

  test('keeps the React Native XMLHttpRequest', () => {
    const filePath =
      '/app/node_modules/react-native/Libraries/Network/XMLHttpRequest.js';

    expect(resolve(filePath)).toEqual({ type: 'sourceFile', filePath });
  });

  test('does not override resolveRequest by default', () => {
    const config = getBundleModeMetroConfig({ serializer: {}, resolver: {} });

    expect(config.resolver).not.toHaveProperty('resolveRequest');
  });

  test('calls an existing resolveRequest', () => {
    const resolution = { type: 'sourceFile', filePath: '/app/custom.js' };
    const resolveRequest = jest.fn(() => resolution);
    const config = getBundleModeMetroConfig(
      { serializer: {}, resolver: { resolveRequest } },
      { disableXMLHttpRequest: true }
    );

    expect(config.resolver.resolveRequest({}, 'custom', 'ios')).toBe(
      resolution
    );
    expect(resolveRequest).toHaveBeenCalledWith({}, 'custom', 'ios');
  });
});
