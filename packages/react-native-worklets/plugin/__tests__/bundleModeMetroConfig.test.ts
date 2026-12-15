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
