import { transformSync } from '@babel/core';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockWriteFileSync = jest.fn();
const mockRenameSync = jest.fn();
const mockRm = jest.fn();

jest.mock('fs', () => {
  const actual: object = jest.requireActual('fs');
  return {
    ...actual,
    writeFileSync: (...args: unknown[]) => mockWriteFileSync(...args),
    renameSync: (...args: unknown[]) => mockRenameSync(...args),
    rm: (...args: unknown[]) => mockRm(...args),
  };
});

// eslint-disable-next-line import/first
import plugin from '../index';

const INPUT = `
  function foo() {
    'worklet';
    return 1;
  }
`;

function runPlugin() {
  return transformSync(INPUT, {
    filename: 'test.js',
    babelrc: false,
    configFile: false,
    plugins: [[plugin, { disableSourceMaps: true, bundleMode: true }]],
  });
}

describe('worklet file write', () => {
  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
    mockWriteFileSync.mockReset();
    mockRenameSync.mockReset();
    mockRm.mockReset();
  });

  test('writes to a temporary file and renames it over the worklet file', () => {
    runPlugin();

    expect(mockWriteFileSync).toHaveBeenCalledTimes(1);
    expect(mockRenameSync).toHaveBeenCalledTimes(1);
    const [tempPath, content] = mockWriteFileSync.mock.calls[0] as [
      string,
      string,
    ];
    const [renamedFrom, renamedTo] = mockRenameSync.mock.calls[0] as [
      string,
      string,
    ];
    expect(renamedTo).toMatch(/[/\\]\.worklets[/\\]\d+\.js$/);
    expect(renamedFrom).toBe(tempPath);
    expect(tempPath.startsWith(`${renamedTo}.`)).toBe(true);
    expect(tempPath).toMatch(/\.tmp$/);
    expect(content).toContain('export default');
    expect(mockRm).not.toHaveBeenCalled();
  });

  test('uses a different temporary file for each write', () => {
    runPlugin();
    runPlugin();

    const [first, second] = mockWriteFileSync.mock.calls.map(
      ([path]) => path as string
    );
    expect(first).not.toBe(second);
  });

  test('removes the temporary file when the rename fails', () => {
    mockRenameSync.mockImplementation(() => {
      throw new Error('rename failed');
    });

    expect(runPlugin).toThrow('rename failed');
    const [tempPath] = mockWriteFileSync.mock.calls[0] as [string];
    expect(mockRm).toHaveBeenCalledWith(
      tempPath,
      { force: true },
      expect.any(Function)
    );
  });

  test('ignores a failed cleanup and rethrows the write error', () => {
    mockRenameSync.mockImplementation(() => {
      throw new Error('rename failed');
    });
    mockRm.mockImplementation((...args: unknown[]) => {
      (args[2] as (error: Error) => void)(new Error('cleanup failed'));
    });

    expect(runPlugin).toThrow('rename failed');
  });
});
