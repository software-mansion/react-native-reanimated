import type { TransformOptions } from '@babel/core';
import { transformSync } from '@babel/core';
import { strict as assert } from 'assert';
import { html } from 'code-tag';

import type { PluginOptions } from '../index';
import plugin from '../index';

const FAKE_HERMESC = '/fake/hermesc';

const mockExecFileSync = jest.fn();

jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  return {
    ...actual,
    execFileSync: (...args: unknown[]) => mockExecFileSync(...args),
  };
});

function runPlugin(
  input: string,
  pluginOpts: PluginOptions = {},
  transformOpts: TransformOptions = {}
) {
  const strippedInput = input.replace(/<\/?script[^>]*>/g, '');
  const transformed = transformSync(strippedInput, {
    filename: __filename,
    compact: false,
    babelrc: false,
    configFile: false,
    ...transformOpts,
    plugins: [[plugin, { getHBCBinary: () => FAKE_HERMESC, ...pluginOpts }]],
  });
  assert(transformed);
  return transformed;
}

describe('worklets babel plugin - hermesBytecode', () => {
  const originalBabelEnv = process.env.BABEL_ENV;
  let warnSpy: jest.SpyInstance;
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    mockExecFileSync.mockReset();
    mockExecFileSync.mockReturnValue(
      Buffer.from([0xc6, 0x1f, 0xbc, 0x03, 0x01, 0x02, 0x03])
    );
    process.env.BABEL_ENV = 'production';
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  afterAll(() => {
    process.env.BABEL_ENV = originalBabelEnv;
  });

  const worklet = (marker: number) => html`<script>
    function foo() {
      'worklet';
      return ${String(marker)};
    }
  </script>`;

  test('emits worklet as a bytecode ArrayBuffer in release', () => {
    const { code } = runPlugin(worklet(1), { hermesBytecode: true });
    assert(code);
    expect(code).toContain('bytecode:');
    expect(code).toContain('new Uint8Array(');
    expect(code).toContain('.buffer');
    expect(code).not.toContain('code: "(function');
    expect(mockExecFileSync).toHaveBeenCalledWith(
      FAKE_HERMESC,
      expect.arrayContaining(['-emit-binary', '-']),
      expect.objectContaining({
        input: expect.stringContaining('function foo'),
        windowsHide: true,
      })
    );
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('compiles the same code again with another Hermes compiler', () => {
    runPlugin(worklet(101), {
      hermesBytecode: true,
      getHBCBinary: () => '/fake/first-hermesc',
    });
    runPlugin(worklet(101), {
      hermesBytecode: true,
      getHBCBinary: () => '/fake/second-hermesc',
    });
    expect(mockExecFileSync.mock.calls.map(([binary]) => binary)).toEqual([
      '/fake/first-hermesc',
      '/fake/second-hermesc',
    ]);
  });

  test('compiles code with the same worklet hash but different output separately', () => {
    const input = html`<script>
      function foo() {
        'worklet';
        return 102 ** 2;
      }
    </script>`;
    const plain = runPlugin(input, { hermesBytecode: true }).code;
    const transformed = runPlugin(input, {
      hermesBytecode: true,
      extraPlugins: ['@babel/plugin-transform-exponentiation-operator'],
    }).code;
    const hashes = [plain, transformed].map(
      (code) => code?.match(/__workletHash\s*=\s*(\d+)/)?.[1]
    );
    expect(hashes[0]).toBeDefined();
    expect(hashes[0]).toBe(hashes[1]);
    const inputs = mockExecFileSync.mock.calls.map(
      ([, , options]) => (options as { input: string }).input
    );
    expect(inputs).toHaveLength(2);
    expect(inputs[0]).not.toBe(inputs[1]);
  });

  test('falls back to a source string when compilation fails', () => {
    mockExecFileSync.mockImplementation(() => {
      throw new Error();
    });
    const { code } = runPlugin(worklet(2), { hermesBytecode: true });
    assert(code);
    expect(code).toContain('code: "(function');
    expect(code).not.toContain('bytecode:');
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('falls back to a source string when getHBCBinary is not provided', () => {
    const { code } = runPlugin(worklet(5), {
      hermesBytecode: true,
      getHBCBinary: undefined,
    });
    assert(code);
    expect(code).toContain('code: "(function');
    expect(code).not.toContain('bytecode:');
    expect(mockExecFileSync).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('does not emit bytecode when the option is disabled', () => {
    const { code } = runPlugin(worklet(3), { hermesBytecode: false });
    assert(code);
    expect(code).not.toContain('bytecode:');
    expect(mockExecFileSync).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  test('does not emit bytecode outside of release builds', () => {
    process.env.BABEL_ENV = 'development';
    const { code } = runPlugin(worklet(4), { hermesBytecode: true });
    assert(code);
    expect(code).not.toContain('bytecode:');
    expect(mockExecFileSync).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
