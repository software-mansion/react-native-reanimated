import '../src/jestMatchers';

import type { TransformOptions } from '@babel/core';
import { transformSync } from '@babel/core';
import { describe, expect, test } from '@jest/globals';
import { strict as assert } from 'assert';
import { html } from 'code-tag';
import * as path from 'path';

import { countOccurrences } from '../jest/pluginTestUtils';

type CapturedFile = { path: string; content: string };

const capturedFiles: CapturedFile[] = [];

// The Oxc transform writes its files from Rust, so they never reach the `fs`
// mock below. Its jest setup records them on `globalThis` instead.
function nativelyEmittedFiles(): CapturedFile[] {
  return ((
    globalThis as { __WORKLETS_OXC_EMITTED__?: CapturedFile[] }
  ).__WORKLETS_OXC_EMITTED__ ??= []);
}

function emittedFiles(): CapturedFile[] {
  return capturedFiles.length > 0 ? [...capturedFiles] : nativelyEmittedFiles();
}

jest.mock('fs', () => {
  const actual: object = jest.requireActual('fs');
  return {
    ...actual,
    writeFileSync: (filepath: string, content: string) => {
      capturedFiles.push({ path: String(filepath), content: String(content) });
    },
    renameSync: (oldPath: string, newPath: string) => {
      const file = capturedFiles.find((f) => f.path === String(oldPath));
      if (file) {
        file.path = String(newPath);
      }
    },
  };
});

// eslint-disable-next-line import/first
import type { PluginOptions } from '../index';
// eslint-disable-next-line import/first
import plugin from '../index';

const MOCK_LOCATION = 'test.js';

type RunResult = {
  code: string;
  files: CapturedFile[];
};

function runPlugin(
  input: string,
  pluginOpts: PluginOptions,
  transformOpts: TransformOptions = {}
): RunResult {
  capturedFiles.length = 0;
  nativelyEmittedFiles().length = 0;
  const strippedInput = input.replace(/<\/?script[^>]*>/g, '');
  const transformed = transformSync(strippedInput, {
    filename: MOCK_LOCATION,
    compact: false,
    babelrc: false,
    configFile: false,
    ...transformOpts,
    plugins: [
      ...(transformOpts.plugins ?? []),
      [
        plugin,
        {
          disableSourceMaps: true,
          relativeSourceLocation: true,
          ...pluginOpts,
        },
      ],
    ],
  });
  assert(transformed);
  return { code: transformed.code ?? '', files: emittedFiles() };
}

function workletText(result: RunResult, bundleMode: boolean): string {
  if (bundleMode) {
    return result.files.map((f) => f.content).join('\n');
  }
  return result.code;
}

describe.each([
  { label: 'bundleless', bundleMode: false },
  { label: 'bundle', bundleMode: true },
])('babel plugin core ($label mode)', ({ bundleMode }) => {
  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
    process.env.WORKLETS_JEST_SHOULD_MOCK_SOURCE_MAP = '1';
    capturedFiles.length = 0;
    nativelyEmittedFiles().length = 0;
  });

  describe('worklet shapes', () => {
    const cases: Array<{ name: string; input: string }> = [
      {
        name: 'FunctionDeclaration',
        input: html`<script>
          function foo(x) {
            'worklet';
            return x + 2;
          }
        </script>`,
      },
      {
        name: 'ArrowFunctionExpression',
        input: html`<script>
          const foo = (x) => {
            'worklet';
            return x + 2;
          };
        </script>`,
      },
      {
        name: 'unnamed FunctionExpression',
        input: html`<script>
          const foo = function (x) {
            'worklet';
            return x + 2;
          };
        </script>`,
      },
      {
        name: 'named FunctionExpression',
        input: html`<script>
          const foo = function foo(x) {
            'worklet';
            return x + 2;
          };
        </script>`,
      },
      {
        name: 'ObjectMethod',
        input: html`<script>
          const foo = {
            bar(x) {
              'worklet';
              return x + 2;
            },
          };
        </script>`,
      },
    ];

    test.each(cases)('workletizes $name', ({ input }) => {
      const result = runPlugin(input, { bundleMode });
      const factoryCount = bundleMode
        ? result.files.length
        : countOccurrences(result.code, 'Factory(');
      expect(factoryCount).toBe(1);
      expect(result.code).toMatchSnapshot();
      if (bundleMode) {
        expect(result.files[0].content).toMatchSnapshot();
      }
    });
  });

  describe('closure handling', () => {
    test('renames an object method worklet that shares its name with a captured binding', () => {
      const input = html`<script>
        const f = (x) => x + 1;
        const o = {
          f(x) {
            'worklet';
            return f(x);
          },
        };
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(/const _f = function\s*\(x\)/);
      expect(text).toMatch(/_f\.__closure = \[f\]/);
    });

    test('does not bind the name of a class method worklet in its body', () => {
      const input = html`<script>
        class C {
          parseInt(x) {
            'worklet';
            return x ? parseInt(x - 1) : 7;
          }
        }
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(/const _parseInt = function\s*\(x\)/);
      expect(text).toMatch(/parseInt\(x - 1\)/);
      expect(text).not.toMatch(/function parseInt\s*\(/);
    });

    test('keeps static and computed class method worklets static and computed', () => {
      const input = html`<script>
        const bar = 'k';
        class C {
          static foo(x) {
            'worklet';
            return x;
          }
          [bar](x) {
            'worklet';
            return x;
          }
        }
      </script>`;

      const { code } = runPlugin(input, { bundleMode });
      expect(code).toMatch(/static foo =/);
      expect(code).toMatch(/\[bar\] =/);
    });

    test('renames an object method worklet named e without colliding with the stack details', () => {
      const input = html`<script>
        const e = (x) => x + 1;
        const o = {
          e(x) {
            'worklet';
            return e(x);
          },
        };
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(
        bundleMode
          ? /const _e = function\s*\(x\)/
          : /const __e = function\s*\(x\)/
      );
    });

    test('does not rename an object method worklet to a global it reads', () => {
      const input = html`<script>
        const f = (x) => x + 1;
        const o = {
          f(x) {
            'worklet';
            return f(x) + _f;
          },
        };
      </script>`;

      const text = workletText(
        runPlugin(input, { bundleMode, strictGlobal: true }),
        bundleMode
      );
      expect(text).toMatch(/const __f = function\s*\(x\)/);
      expect(text).toMatch(/return f\(x\) \+ _f/);
    });

    test('renames an object method worklet to avoid a name its parameter default reads', () => {
      const input = html`<script>
        const o = {
          fetch(x = fetch) {
            'worklet';
            return x;
          },
        };
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(/const _fetch = function\s*\(x = fetch\)/);
    });

    test('renames a worklet named global in development Legacy Eval Mode', () => {
      const input = html`<script>
        function global() {
          'worklet';
          return 1;
        }
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(
        bundleMode ? /const global = function/ : /const _global = function/
      );
    });

    test('keeps recursion working when a recursive worklet is renamed', () => {
      const input = html`<script>
        function _e(x) {
          'worklet';
          return x <= 0 ? 0 : _e(x - 1);
        }
        const g = function _e(x) {
          'worklet';
          return x <= 0 ? 0 : _e(x - 1);
        };
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text.match(/_e\(x - 1\)/g)).toHaveLength(2);
      expect(
        text.match(
          bundleMode ? /const _e = function/g : /const __e = function _e\(x\)/g
        )
      ).toHaveLength(2);
    });

    test('keeps the name of a recursive worklet', () => {
      const input = html`<script>
        function countdown(n) {
          'worklet';
          return n > 0 ? countdown(n - 1) : 0;
        }
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(/const countdown = function/);
      expect(text).toMatch(/countdown\(n - 1\)/);
    });

    test('keeps the outer binding in the worklet code of an object method', () => {
      const input = html`<script>
        const f = (x) => x + 1;
        const o = {
          f(x) {
            'worklet';
            return f(x);
          },
        };
      </script>`;

      const { code } = runPlugin(input, { bundleMode });
      if (!bundleMode) {
        const workletCode = code.match(/code: "([^"]*)"/)?.[1];
        expect(workletCode).toMatch(/return f\(x\)/);
      }
    });

    test('keeps a computed key of an object method worklet', () => {
      const input = html`<script>
        const key = 'foo';
        const o = {
          [key]() {
            'worklet';
            return 1;
          },
        };
      </script>`;

      const { code } = runPlugin(input, { bundleMode });
      expect(code).toMatch(/\[key\]:/);
    });

    test('renames an object method worklet that shares its name with a forwarded import', () => {
      const input = html`<script>
        import { f } from 'react-native-worklets';
        const o = {
          f(x) {
            'worklet';
            return f(x);
          },
        };
      </script>`;

      const text = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(text).toMatch(/const _f = function\s*\(x\)/);
      expect(text).toMatch(/return f\(x\)/);
    });

    test('does not capture default globals', () => {
      const input = html`<script>
        function f() {
          'worklet';
          console.log('hi');
          return Math.random();
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(workletText(result, bundleMode)).toMatchSnapshot();
    });

    test('does not capture navigator', () => {
      const input = html`<script>
        function f() {
          'worklet';
          return navigator.gpu;
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(workletText(result, bundleMode)).toMatchSnapshot();
    });

    test('captures locally bound variables shadowing globals', () => {
      const input = html`<script>
        const console = {
          log: () => 42,
        };

        function f() {
          'worklet';
          console.log(console);
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(workletText(result, bundleMode)).toMatchSnapshot();
    });

    test('captures multiple closure variables', () => {
      const input = html`<script>
        const a = 1;
        const b = 2;
        function foo() {
          'worklet';
          return a + b;
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(workletText(result, bundleMode)).toMatchSnapshot();
    });

    test('allows assigning to a captured variable', () => {
      const input = html`<script>
        let x = 0;
        function foo() {
          'worklet';
          if (x > 1) {
            x = 0;
          }
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(workletText(result, bundleMode)).toMatchSnapshot();
    });
  });

  describe('autoworkletization', () => {
    test('workletizes useAnimatedStyle callback', () => {
      const input = html`<script>
        import { useAnimatedStyle } from 'react-native-reanimated';
        function Box() {
          const style = useAnimatedStyle(() => ({ width: 100 }));
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(result.code).toMatchSnapshot();
      if (bundleMode) {
        expect(result.files[0].content).toMatchSnapshot();
      }
    });
  });

  describe('autoworkletization of runtime APIs', () => {
    function factoryCount(input: string): number {
      const result = runPlugin(input, { bundleMode });
      return bundleMode
        ? result.files.length
        : countOccurrences(result.code, 'Factory(');
    }

    test.each([
      {
        name: 'runOnRuntimeAsyncWithId callback',
        input: html`<script>
          import { runOnRuntimeAsyncWithId } from 'react-native-worklets';
          runOnRuntimeAsyncWithId(1, () => 42);
        </script>`,
        expected: 1,
      },
      {
        name: 'createWorkletRuntime initializer arrow function',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          createWorkletRuntime({ name: 'rt', initializer: () => {} });
        </script>`,
        expected: 1,
      },
      {
        name: 'createWorkletRuntime initializer method',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          createWorkletRuntime({ initializer() {} });
        </script>`,
        expected: 1,
      },
      {
        name: 'createWorkletRuntime initializer with a string key',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          createWorkletRuntime({ 'initializer': function () {} });
        </script>`,
        expected: 1,
      },
      {
        name: 'createWorkletRuntime initializer referenced by name',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          const init = () => {};
          createWorkletRuntime({ initializer: init });
        </script>`,
        expected: 1,
      },
      {
        name: 'createWorkletRuntime initializer next to a spread',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          const base = { name: 'rt' };
          createWorkletRuntime({ ...base, initializer: () => {} });
        </script>`,
        expected: 1,
      },
      {
        name: 'deprecated createWorkletRuntime initializer argument',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          createWorkletRuntime('rt', () => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'createShareable decorators',
        input: html`<script>
          import { createShareable } from 'react-native-worklets';
          createShareable(2, 0, {
            hostDecorator: (shareable) => shareable,
            guestDecorator(shareable) {
              return shareable;
            },
          });
        </script>`,
        expected: 2,
      },
      {
        name: 'registerCustomSerializable callbacks',
        input: html`<script>
          import { registerCustomSerializable } from 'react-native-worklets';
          registerCustomSerializable({
            name: 'Foo',
            determine: (value) => 'a' in value,
            pack: (value) => ({ a: value.a }),
            unpack(value) {
              return { a: value.a };
            },
          });
        </script>`,
        expected: 3,
      },
      {
        name: 'withTiming custom easing',
        input: html`<script>
          import { withTiming } from 'react-native-reanimated';
          withTiming(1, { duration: 300, easing: (t) => t * t });
        </script>`,
        expected: 1,
      },
      {
        name: 'withTiming custom easing referenced by name',
        input: html`<script>
          import { withTiming } from 'react-native-reanimated';
          const square = (t) => t * t;
          withTiming(1, { easing: square });
        </script>`,
        expected: 1,
      },
      {
        name: 'useHandler handlers',
        input: html`<script>
          import { useHandler } from 'react-native-reanimated';
          const base = {};
          useHandler({
            ...base,
            onScroll: (event) => event,
            onBeginDrag(event) {
              return event;
            },
          });
        </script>`,
        expected: 2,
      },
    ])('workletizes $name', ({ input, expected }) => {
      expect(factoryCount(input)).toBe(expected);
    });

    test.each([
      {
        name: 'other functions in the createWorkletRuntime config',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          createWorkletRuntime({ name: 'rt', other: () => {} });
        </script>`,
      },
      {
        name: 'a computed initializer key',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          const key = 'initializer';
          createWorkletRuntime({ [key]: () => {} });
        </script>`,
      },
      {
        name: 'other functions in the createShareable config',
        input: html`<script>
          import { createShareable } from 'react-native-worklets';
          createShareable(2, 0, { other: () => {} });
        </script>`,
      },
      {
        name: 'withTiming easing built by a call',
        input: html`<script>
          import { withTiming, Easing } from 'react-native-reanimated';
          withTiming(1, { easing: Easing.bezier(0.25, 0.1, 0.25, 1) });
        </script>`,
      },
    ])('does not workletize $name', ({ input }) => {
      expect(factoryCount(input)).toBe(0);
    });

    test.each([
      {
        name: 'createWorkletRuntime initializer',
        input: html`<script>
          import { createWorkletRuntime } from 'react-native-worklets';
          createWorkletRuntime({ other: () => 1, initializer: () => 2 });
        </script>`,
      },
      {
        name: 'createShareable hostDecorator',
        input: html`<script>
          import { createShareable } from 'react-native-worklets';
          createShareable(2, 0, { other: () => 1, hostDecorator: () => 2 });
        </script>`,
      },
      {
        name: 'withTiming easing',
        input: html`<script>
          import { withTiming } from 'react-native-reanimated';
          withTiming(1, { other: () => 1, easing: () => 2 });
        </script>`,
      },
    ])('workletizes only the $name in the config', ({ input }) => {
      const output = workletText(runPlugin(input, { bundleMode }), bundleMode);
      expect(output).toContain('return 2');
      expect(output).not.toContain('return 1');
    });
  });

  describe('autoworkletization of shared transition callbacks', () => {
    function factoryCount(input: string): number {
      const result = runPlugin(input, { bundleMode });
      return bundleMode
        ? result.files.length
        : countOccurrences(result.code, 'Factory(');
    }

    test.each([
      {
        name: 'withCallback on SharedTransition',
        input: html`<script>
          SharedTransition.withCallback((finished) => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'withCallback after duration',
        input: html`<script>
          SharedTransition.duration(300).withCallback((finished) => {
            console.log(finished);
          });
        </script>`,
        expected: 1,
      },
      {
        name: 'withCallback after a spring config',
        input: html`<script>
          SharedTransition.springify(400)
            .dampingRatio(0.8)
            .reduceMotion(ReduceMotion.System)
            .withCallback((finished) => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'withCallback after fadeContent',
        input: html`<script>
          SharedTransition.fadeContent({ fadeOut: { end: 0.5 } })
            .delay(100)
            .withCallback((finished) => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'custom animation and withCallback',
        input: html`<script>
          SharedTransition.custom((values) => ({
            width: withTiming(values.targetWidth),
          }))
            .duration(800)
            .withCallback((finished) => {});
        </script>`,
        expected: 2,
      },
      {
        name: 'progress animation and withCallback',
        input: html`<script>
          SharedTransition.duration(800)
            .progressAnimation((values, progress) => ({ opacity: progress }))
            .defaultTransitionType(SharedTransitionType.PROGRESS_ANIMATION)
            .withCallback((finished) => {});
        </script>`,
        expected: 2,
      },
      {
        name: 'progress animation after withCallback',
        input: html`<script>
          SharedTransition.withCallback((finished) => {}).progressAnimation(
            (values, progress) => ({ opacity: progress })
          );
        </script>`,
        expected: 2,
      },
      {
        name: 'withCallback of FadeIn after the new chain methods',
        input: html`<script>
          FadeIn.withTargetValues({ opacity: 1 })
            .reduceMotion(ReduceMotion.System)
            .springify()
            .dampingRatio(0.8)
            .withCallback((finished) => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'withCallback of FadeIn after frameDriven',
        input: html`<script>
          FadeIn.frameDriven().withCallback((finished) => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'withCallback of a Keyframe after frameDriven',
        input: html`<script>
          new Keyframe({ 100: { opacity: 1 } })
            .frameDriven()
            .withCallback((finished) => {});
        </script>`,
        expected: 1,
      },
      {
        name: 'static progress animation',
        input: html`<script>
          SharedTransition.progressAnimation((values, progress) => ({
            opacity: progress,
          }));
        </script>`,
        expected: 1,
      },
    ])('workletizes $name', ({ input, expected }) => {
      expect(factoryCount(input)).toBe(expected);
    });

    test.each([
      {
        name: 'withCallback on an unknown object',
        input: html`<script>
          SharedTransitionHelper.duration(300).withCallback((finished) => {});
        </script>`,
      },
      {
        name: 'custom on an unknown object',
        input: html`<script>
          animations.custom((values) => values);
        </script>`,
      },
      {
        name: 'a callback referenced by name',
        input: html`<script>
          const onEnd = (finished) => {};
          SharedTransition.duration(300).withCallback(onEnd);
        </script>`,
      },
    ])('does not workletize $name', ({ input }) => {
      expect(factoryCount(input)).toBe(0);
    });
  });

  describe('worklet hash', () => {
    function workletHashes(
      input: string,
      filename = 'test.js',
      pluginOpts: PluginOptions = {}
    ) {
      const { code, files } = runPlugin(input, pluginOpts, {
        filename: path.join(__dirname, filename),
        parserOpts: filename.endsWith('.ts')
          ? { plugins: ['typescript'] }
          : undefined,
      });
      const output = [code, ...files.map((file) => file.content)].join('\n');
      return [...output.matchAll(/__workletHash\s*=\s*(0x[\da-f]+|\d+)/gi)].map(
        (match) => Number(match[1])
      );
    }

    function workletHash(input: string, filename = 'test.js') {
      const hashes = workletHashes(input, filename);
      expect(hashes).toHaveLength(1);
      return hashes[0];
    }

    const worklet = "function foo() {\n  'worklet';\n  return 1;\n}\n";

    test('gives identical anonymous worklets in one file the same hash', () => {
      const hashes = workletHashes(
        "const foo = () => {\n  'worklet';\n  return 1;\n};\nconst bar = () => {\n  'worklet';\n  return 1;\n};\n"
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).toBe(hashes[1]);
    });

    test('separates named functions with the same body', () => {
      const hashes = workletHashes(
        "scheduleOnUI(function functionNameA() {\n  'worklet';\n  throw new Error();\n});\nscheduleOnUI(function functionNameB() {\n  'worklet';\n  throw new Error();\n});\nfunction functionNameC() {\n  'worklet';\n  throw new Error();\n}\n"
      );
      expect(hashes).toHaveLength(3);
      expect(new Set(hashes).size).toBe(3);
    });

    test('separates object methods with the same body', () => {
      const hashes = workletHashes(
        "const obj = {\n  foo() {\n    'worklet';\n    return 1;\n  },\n  bar() {\n    'worklet';\n    return 1;\n  },\n};\n"
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
    });

    test('gives the same hash for an object method with a computed key in both plugins', () => {
      expect(
        workletHash(
          "const foo = 'k';\nconst o = {\n  [foo](x) {\n    'worklet';\n    return x;\n  },\n};\n"
        )
      ).toBe(10592212450029);
    });

    test('separates a recursive function from an object method calling a global of the same name', () => {
      const hashes = workletHashes(
        "const a = function parseInt(x) {\n  'worklet';\n  return x ? parseInt(x - 1) : 7;\n};\nconst o = {\n  parseInt(x) {\n    'worklet';\n    return x ? parseInt(x - 1) : 7;\n  },\n};\n"
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
    });

    test('gives class method worklets the same hashes in both plugins', () => {
      const hashes = workletHashes(
        "const bar = 'k';\nclass C {\n  parseInt(x) {\n    'worklet';\n    return x ? parseInt(x - 1) : 7;\n  }\n  static foo(x) {\n    'worklet';\n    return x;\n  }\n  [bar](x) {\n    'worklet';\n    return x;\n  }\n}\n"
      );
      expect(hashes).toEqual([9907725056628, 10580324566725, 10592212450029]);
    });

    test('changes the hash when the body or a parameter changes', () => {
      const before = workletHash(worklet);
      expect(
        workletHash("function foo() {\n  'worklet';\n  return 2;\n}\n")
      ).not.toBe(before);
      expect(
        workletHash("function foo(x) {\n  'worklet';\n  return 1;\n}\n")
      ).not.toBe(before);
    });

    test('keeps the hash when the worklet moves in the file', () => {
      expect(workletHash('\n\n' + worklet)).toBe(workletHash(worklet));
    });

    test('changes the hash for the same code in another file', () => {
      expect(workletHash(worklet, 'nested/test.js')).not.toBe(
        workletHash(worklet)
      );
    });

    test('separates identical text that captures different variables', () => {
      const hashes = workletHashes(
        "function a(value) {\n  return () => {\n    'worklet';\n    return value;\n  };\n}\nfunction b() {\n  return () => {\n    'worklet';\n    return value;\n  };\n}\n",
        'test.js',
        { strictGlobal: true }
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
    });

    test('separates an expression body from a block body with the same text', () => {
      const hashes = workletHashes(
        "import { useDerivedValue } from 'react-native-reanimated';\nconst a = useDerivedValue(() => ({ value: 1 }));\nconst b = useDerivedValue(() => { value: 1 });\n"
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
    });

    test('hashes the source text of autoworkletized concise arrows', () => {
      expect(
        workletHash(
          "import { useDerivedValue } from 'react-native-reanimated';\nconst value = useDerivedValue(() => 1 + 2);\n"
        )
      ).toBe(16245832944540);
    });

    test('derives the hash from the relative path and the raw function text', () => {
      expect(
        workletHash(
          "const text = 'zażółć';\nconst foo = () => {\n  'worklet';\n  return text;\n};\n"
        )
      ).toBe(6803356437101);
    });

    test('orders forwarded import names by UTF-16 code units', () => {
      const hashes = workletHashes(
        "import { \u{10400}, \uFF21 } from 'react-native-worklets';\nconst w = () => {\n  'worklet';\n  return [\u{10400}, \uFF21];\n};\n",
        'test.js',
        { bundleMode: true }
      );
      expect(hashes).toEqual([16370015007565]);
    });

    test('gives the same hash for LF and CRLF line endings', () => {
      expect(workletHash(worklet.replace(/\n/g, '\r\n'))).toBe(
        workletHash(worklet)
      );
    });

    test('separates a self-reference from a forwarded import with the same name', () => {
      const hashes = workletHashes(
        "import { f } from 'react-native-worklets';\nconst a = function f(x) {\n  'worklet';\n  return f(x);\n};\nconst o = {\n  f(x) {\n    'worklet';\n    return f(x);\n  },\n};\n",
        'test.js',
        { bundleMode: true }
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
      expect(hashes[1]).toBe(2051137924098);
    });

    test('includes a TypeScript this parameter in the hash', () => {
      const withThis = workletHash(
        "function foo(this: { scale: number }, x: number) {\n  'worklet';\n  return x;\n}\n",
        'test.ts'
      );
      expect(withThis).not.toBe(
        workletHash(
          "function foo(x: number) {\n  'worklet';\n  return x;\n}\n",
          'test.ts'
        )
      );
      expect(withThis).toBe(3617480941307);
    });
  });

  describe('without worklets', () => {
    test('leaves code untouched and emits no factory', () => {
      const input = html`<script>
        function foo() {
          var x = 1;
        }
      </script>`;

      const result = runPlugin(input, { bundleMode });
      expect(result.files).toHaveLength(0);
      expect(result.code).toMatchSnapshot();
    });
  });

  describe('state environment flavor detection', () => {
    const sampleInput = html`<script>
      function foo() {
        'worklet';
        return 1;
      }
    </script>`;

    function transformWithEnvName(envName: string): string {
      const result = runPlugin(sampleInput, { bundleMode }, { envName });
      return workletText(result, bundleMode);
    }

    test('envName "production" is detected as release', () => {
      expect(transformWithEnvName('production')).not.toContain(
        '__pluginVersion'
      );
    });

    test('envName "development" is not detected as release', () => {
      expect(transformWithEnvName('development')).toContain('__pluginVersion');
    });
  });

  describe('for react-compiler', () => {
    test('prevents outlining from worklet functions', () => {
      const input = html`<script>
        const TestComponent = ({ number }) => {
          const keyToIndex = useDerivedValue(() => [1, 2, 3].map(() => null));

          return null;
        };
      </script>`;

      const result = runPlugin(
        input,
        { bundleMode },
        { envName: 'development', plugins: ['babel-plugin-react-compiler'] }
      );

      const notOutlinedFunction = '.map(() => null);';
      const output = bundleMode ? result.files[0].content : result.code;

      expect(output).toMatch(notOutlinedFunction);
      expect(output).toMatchSnapshot();
    });
  });
});
