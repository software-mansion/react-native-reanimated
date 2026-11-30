import type { TransformOptions } from '@babel/core';
import { transformSync } from '@babel/core';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { strict as assert } from 'assert';
import { html } from 'code-tag';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { countOccurrences } from '../jest/pluginTestUtils';

type CapturedFile = { path: string; content: string };

const capturedFiles: CapturedFile[] = [];

// The OXC transform writes its files from Rust, so they never reach the `fs`
// mock below. Its jest setup records them on `globalThis` instead.
function nativelyEmittedFiles(): CapturedFile[] {
  return ((
    globalThis as { __WORKLETS_OXC_EMITTED__?: CapturedFile[] }
  ).__WORKLETS_OXC_EMITTED__ ??= []);
}

jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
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
import { version as packageVersion } from '../../package.json';
// eslint-disable-next-line import/first
import type { PluginOptions } from '../index';
// eslint-disable-next-line import/first
import plugin from '../index';

const MOCK_LOCATION = '/dev/null';
const TEST_LOCATION = 'test.js';
const MOCK_TSX_LOCATION = 'test.tsx';

type RunResult = {
  code: string;
  files: CapturedFile[];
};
const REQUIRE_PREFIX = 'require("react-native-worklets/.worklets/';

expect.addSnapshotSerializer({
  test: (v: unknown): v is string =>
    typeof v === 'string' &&
    (v.includes('\\\\') || /(?<![A-Za-z])[A-Za-z]:[/\\]/.test(v)),
  serialize: (v, c, i, d, r, printer) =>
    printer(
      (v as string)
        .replace(/(?<![A-Za-z])[A-Za-z]:[\\/]+/g, '/')
        .replace(/\\\\/g, '/'),
      c,
      i,
      d,
      r
    ),
});

function transformWithPlugin(
  input: string,
  transformOpts: TransformOptions,
  pluginOpts: PluginOptions,
  filename: string
): string {
  const strippedInput = input.replace(/<\/?script[^>]*>/g, '');
  const transformed = transformSync(strippedInput, {
    filename,
    caller: { name: 'metro', bundler: 'metro' },
    compact: false,
    babelrc: false,
    configFile: false,
    ...transformOpts,
    plugins: [...(transformOpts.plugins || []), [plugin, pluginOpts]],
  });
  assert(transformed);
  return transformed.code ?? '';
}

function emittedFiles(): CapturedFile[] {
  return capturedFiles.length > 0 ? [...capturedFiles] : nativelyEmittedFiles();
}

function runPlugin(
  input: string,
  transformOpts: TransformOptions = {},
  pluginOpts: PluginOptions = {},
  filename: string = MOCK_LOCATION
): RunResult {
  const startIndex = capturedFiles.length;
  const nativeStartIndex = nativelyEmittedFiles().length;
  const code = transformWithPlugin(input, transformOpts, pluginOpts, filename);
  return {
    code,
    files:
      capturedFiles.length > startIndex
        ? capturedFiles.slice(startIndex)
        : nativelyEmittedFiles().slice(nativeStartIndex),
  };
}

function workletText(result: RunResult): string {
  return result.files.map((f) => f.content).join('\n');
}

describe('babel plugin', () => {
  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
    capturedFiles.length = 0;
  });

  describe('generally', () => {
    test('injects its version', () => {
      process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '0';
      const input = html`<script>
        function foo() {
          'worklet';
          var foo = 'bar';
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain(
        `__pluginVersion = "${packageVersion}"`
      );
    });

    test('transforms', () => {
      const input = html`<script>
        import Animated, {
          useAnimatedStyle,
          useSharedValue,
        } from 'react-native-reanimated';

        function Box() {
          const offset = useSharedValue(0);

          const animatedStyles = useAnimatedStyle(() => {
            return {
              transform: [{ translateX: offset.value * 255 }],
            };
          });

          return (
            <>
              <Animated.View style={[styles.box, animatedStyles]} />
              <Button
                onPress={() => (offset.value = Math.random())}
                title="Move"
              />
            </>
          );
        }
      </script>`;

      const { code, files } = runPlugin(input, {
        plugins: ['@babel/plugin-syntax-jsx'],
      });
      expect(files).toHaveLength(1);
      expect(code).toContain(REQUIRE_PREFIX);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('removes comments from worklets', () => {
      const input = html`<script>
        const f = () => {
          'worklet';
          // some comment
          /*
           * other comment
           */
          return true;
        };
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).not.toContain('some comment');
      expect(files[0].content).not.toContain('other comment');
      expect(files[0].content).toMatchSnapshot();
    });

    test('supports recursive calls', () => {
      const input = html`<script>
        const a = 1;
        function foo(t) {
          'worklet';
          if (t > 0) {
            return a + foo(t - 1);
          }
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('foo(t - 1)');
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });
  });

  describe('for worklet names', () => {
    test('names ObjectMethod with expression key', () => {
      const input = html`<script>
        const obj = {
          ['foo']() {
            'worklet';
          },
        };
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatch(
        /(\[(['"])foo\2\]|(['"])foo\3): require\("react-native-worklets\/\.worklets\/\d+\.js"\)\.default/
      );
    });

    test('unnamed ArrowFunctionExpression', () => {
      const input = html`<script>
        const x = 1;
        () => {
          'worklet';
          return x;
        };
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/function null[0-9]+Factory\(/gm);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('unnamed FunctionExpression', () => {
      const input = html`<script>
        const x = 1;
        [
          function () {
            'worklet';
            return x;
          },
        ]();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/function null[0-9]+Factory\(/gm);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('appends file name to function name', () => {
      const input = html`<script>
        const x = 1;
        function foo() {
          'worklet';
          return x;
        }
      </script>`;

      const { code, files } = runPlugin(input, {}, {}, '/source.js');
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(
        /function foo_sourceJs[0-9]+Factory\(/gm
      );
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('appends library name to function name', () => {
      const input = html`<script>
        const x = 1;
        function foo() {
          'worklet';
          return x;
        }
      </script>`;

      const { code, files } = runPlugin(
        input,
        {},
        {},
        '/node_modules/library/source.js'
      );
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(
        /function foo_library_sourceJs[0-9]+Factory\(/gm
      );
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('handles names with illegal characters', () => {
      const input = html`<script>
        const x = 1;
        function foo() {
          'worklet';
          return x;
        }
      </script>`;

      const { code, files } = runPlugin(input, {}, {}, '/-source.js');
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(
        /function foo_SourceJs[0-9]+Factory\(/gm
      );
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('preserves recursion', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          foo(1);
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('foo(1)');
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });
  });

  describe('for DirectiveLiterals', () => {
    test("doesn't transform string literals", () => {
      const input = html`<script>
        function foo(x) {
          'worklet';
          const bar = 'worklet'; // prettier-ignore
          const baz = "worklet"; // prettier-ignore
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/const bar = (['"])worklet\1;/);
      expect(files[0].content).toMatch(/const baz = (['"])worklet\1;/);
      expect(files[0].content).not.toMatch(/^\s*(['"])worklet\1;/m);
    });

    test("doesn't bother other Directive Literals", () => {
      const input = html`<script>
        function foo() {
          'foobar';
          var foo = 'bar';
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toContain('foobar');
      expect(code).toMatchSnapshot();
    });

    test("doesn't transform functions without 'worklet' directive", () => {
      const input = html`<script>
        function f(x) {
          return x + 2;
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).not.toContain(REQUIRE_PREFIX);
      expect(code).toMatchSnapshot();
    });

    test('removes "worklet"; directive from worklets', () => {
      const input = html`<script>
        function foo(x) {
          "worklet"; // prettier-ignore
          return x + 2;
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).not.toContain('"worklet";');
      expect(files[0].content).not.toContain('"worklet";');
      expect(code).toMatchSnapshot();
    });

    test("removes 'worklet'; directive from worklets", () => {
      const input = html`<script>
        function foo(x) {
          'worklet'; // prettier-ignore
          return x + 2;
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).not.toContain("'worklet';");
      expect(files[0].content).not.toContain("'worklet';");
      expect(code).toMatchSnapshot();
    });
  });

  describe('for closure capturing', () => {
    test('captures worklets environment', () => {
      const input = html`<script>
        const x = 5;

        const objX = { x };

        function f() {
          'worklet';
          return { res: x + objX.x };
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('f.__closure = [x, objX]');
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test("doesn't capture arguments", () => {
      const input = html`<script>
        function f(a, b, c) {
          'worklet';
          console.log(arguments);
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).not.toContain('__closure');
      expect(code).toMatchSnapshot();
    });

    test("doesn't capture objects' properties", () => {
      const input = html`<script>
        const foo = { bar: 42 };

        function f() {
          'worklet';
          console.log(foo.bar);
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('f.__closure = [foo]');
      expect(code).toMatchSnapshot();
    });
  });

  describe('for function hooks', () => {
    test('workletizes hook wrapped unnamed FunctionExpression automatically', () => {
      const input = html`<script>
        const animatedStyle = useAnimatedStyle(function () {
          return {
            width: 50,
          };
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toContain(REQUIRE_PREFIX);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('workletizes hook wrapped named FunctionExpression automatically', () => {
      const input = html`<script>
        const animatedStyle = useAnimatedStyle(function foo() {
          return {
            width: 50,
          };
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toContain(REQUIRE_PREFIX);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('workletizes hook wrapped worklet reference automatically', () => {
      const input = html`<script>
        const style = () => {
          return {
            color: 'red',
            backgroundColor: 'blue',
          };
        };
        const animatedStyle = useAnimatedStyle(style);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toContain(REQUIRE_PREFIX);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });
  });

  describe('for object hooks', () => {
    test('workletizes useAnimatedScrollHandler wrapped ArrowFunctionExpression automatically', () => {
      const input = html`<script>
        useAnimatedScrollHandler({
          onScroll: (event) => {
            console.log(event);
          },
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes useAnimatedScrollHandler wrapped unnamed FunctionExpression automatically', () => {
      const input = html`<script>
        useAnimatedScrollHandler({
          onScroll: function (event) {
            console.log(event);
          },
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes useAnimatedScrollHandler wrapped named FunctionExpression automatically', () => {
      const input = html`<script>
        useAnimatedScrollHandler({
          onScroll: function onScroll(event) {
            console.log(event);
          },
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes useAnimatedScrollHandler wrapped ObjectMethod automatically', () => {
      const input = html`<script>
        useAnimatedScrollHandler({
          onScroll(event) {
            console.log(event);
          },
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('supports empty object in useAnimatedScrollHandler', () => {
      const input = html`<script>
        useAnimatedScrollHandler({});
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('transforms each object property in useAnimatedScrollHandler', () => {
      const input = html`<script>
        useAnimatedScrollHandler({
          onScroll: () => {},
          onBeginDrag: () => {},
          onEndDrag: () => {},
          onMomentumBegin: () => {},
          onMomentumEnd: () => {},
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(5);
      expect(countOccurrences(code, REQUIRE_PREFIX)).toBe(5);
      expect(code).toMatchSnapshot();
    });

    test('transforms ArrowFunctionExpression as argument of useAnimatedScrollHandler', () => {
      const input = html`<script>
        useAnimatedScrollHandler((event) => {
          console.log(event);
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('transforms unnamed FunctionExpression as argument of useAnimatedScrollHandler', () => {
      const input = html`<script>
        useAnimatedScrollHandler(function (event) {
          console.log(event);
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('transforms named FunctionExpression as argument of useAnimatedScrollHandler', () => {
      const input = html`<script>
        useAnimatedScrollHandler(function foo(event) {
          console.log(event);
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });
  });

  describe('for react-native-gesture-handler', () => {
    test('workletizes referenced gesture callbacks using the hooks api', () => {
      const input = html`<script>
        const onBegin = () => {
          console.log('onBegin');
        };
        const foo = useTapGesture({
          numberOfTaps: 2,
          onBegin: onBegin,
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatch(
        /const onBegin = require\("react-native-worklets\/\.worklets\/\d+\.js"\)\.default;/
      );
      expect(code).toMatch(
        /useTapGesture\(\{\s*numberOfTaps: 2,\s*onBegin(: onBegin)?\s*\}\)/
      );
    });

    test('workletizes gesture callbacks using the hooks api', () => {
      const input = html`<script>
        const foo = useTapGesture({
          numberOfTaps: 2,
          onBegin: () => {
            console.log('onBegin');
          },
          onStart: (_event) => {
            console.log('onStart');
          },
          onEnd: (_event, _success) => {
            console.log('onEnd');
          },
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(3);
      expect(code).toMatchSnapshot();
    });

    test('workletizes referenced gesture callbacks using the hooks api and shorthand syntax', () => {
      const input = html`<script>
        const onBegin = () => {
          console.log('onBegin');
        };
        const foo = useTapGesture({
          numberOfTaps: 2,
          onBegin,
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes possibly chained gesture object callback functions automatically', () => {
      const input = html`<script>
        const foo = Gesture.Tap()
          .numberOfTaps(2)
          .onBegin(() => {
            console.log('onBegin');
          })
          .onStart((_event) => {
            console.log('onStart');
          })
          .onEnd((_event, _success) => {
            console.log('onEnd');
          });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(3);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize irrelevant chained gesture object callback functions", () => {
      const input = html`<script>
        const foo = Gesture.Tap().toString();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't transform standard callback functions", () => {
      const input = html`<script>
        const foo = Something.Tap().onEnd((_event, _success) => {
          console.log('onEnd');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't transform chained methods of objects containing Gesture property", () => {
      const input = html`<script>
        const foo = Something.Gesture.Tap().onEnd(() => {
          console.log('onEnd');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('transforms spread operator in worklets for arrays', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          const bar = [4, 5];
          const baz = [1, ...[2, 3], ...bar];
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('...[2, 3]');
      expect(files[0].content).toContain('...bar');
      expect(files[0].content).toMatchSnapshot();
    });

    test('transforms spread operator in worklets for objects', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          const bar = { d: 4, e: 5 };
          const baz = { a: 1, ...{ b: 2, c: 3 }, ...bar };
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('...bar');
      expect(files[0].content).toMatchSnapshot();
    });

    test('transforms spread operator in worklets for function arguments', () => {
      const input = html`<script>
        function foo(...args) {
          'worklet';
          console.log(args);
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('...args');
      expect(files[0].content).toMatchSnapshot();
    });

    test('transforms spread operator in worklets for function calls', () => {
      const input = html`<script>
        function foo(arg) {
          'worklet';
          console.log(...arg);
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('...arg');
      expect(files[0].content).toMatchSnapshot();
    });

    test('transforms spread operator in Animated component', () => {
      const input = html`<script>
        function App() {
          return (
            <Animated.View
              style={[style, { ...styles.container, width: sharedValue.value }]}
            />
          );
        }
      </script>`;

      const { code } = runPlugin(input, {
        plugins: ['@babel/plugin-syntax-jsx'],
      });
      expect(code).toMatchSnapshot();
    });

    test('workletizes referenced callbacks', () => {
      const input = html`<script>
        const onStart = () => {};
        const foo = Gesture.Tap().onStart(onStart);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });
  });

  describe('for sequence expressions', () => {
    test('supports SequenceExpression', () => {
      const input = html`<script>
        function App() {
          (0, fun)({ onStart() {} }, []);
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('supports SequenceExpression, with objectHook', () => {
      const input = html`<script>
        function App() {
          (0, useAnimatedScrollHandler)({ onScroll() {} }, []);
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('supports SequenceExpression, with worklet', () => {
      const input = html`<script>
        function App() {
          (0, fun)(
            {
              onStart() {
                'worklet';
              },
            },
            []
          );
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).not.toContain("'worklet';");
      expect(code).toMatchSnapshot();
    });

    test('supports SequenceExpression, many arguments', () => {
      const input = html`<script>
        function App() {
          (0, 3, fun)(
            {
              onStart() {
                'worklet';
              },
            },
            []
          );
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).not.toContain("'worklet';");
      expect(code).toMatchSnapshot();
    });

    test('supports SequenceExpression, with worklet closure', () => {
      const input = html`<script>
        function App() {
          const obj = { a: 1, b: 2 };
          (0, fun)(
            {
              onStart() {
                'worklet';
                const a = obj.a;
              },
            },
            []
          );
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('onStart.__closure = [obj]');
      expect(code).toMatchSnapshot();
    });
  });

  describe('is idempotent', () => {
    test('for common cases', () => {
      function resultIsIdempotent(input: string) {
        const firstResult = runPlugin(input).code;
        assert(firstResult);
        const secondResult = runPlugin(firstResult).code;
        return firstResult === secondResult;
      }

      const input1 = html`<script>
        const foo = useAnimatedStyle(() => {
          const x = 1;
        });
      </script>`;
      expect(resultIsIdempotent(input1)).toBe(true);

      const input2 = html`<script>
        const foo = useAnimatedStyle(() => {
          const bar = useAnimatedStyle(() => {
            const x = 1;
          });
        });
      </script>`;
      expect(resultIsIdempotent(input2)).toBe(true);

      const input3 = html`<script>
        const foo = useAnimatedStyle(function named() {
          const bar = useAnimatedStyle(function named() {
            const x = 1;
          });
        });
      </script>`;
      expect(resultIsIdempotent(input3)).toBe(true);

      const input4 = html`<script>
        const foo = (x) => {
          return () => {
            'worklet';
            return x;
          };
        };
      </script>`;
      expect(resultIsIdempotent(input4)).toBe(true);

      const input5 = html`<script>
        const foo = useAnimatedStyle({
          method() {
            'worklet';
            const x = 1;
          },
        });
      </script>`;
      expect(resultIsIdempotent(input5)).toBe(true);

      const input6 = html`<script>
        const foo = () => {
          'worklet';
          return useAnimatedStyle(() => {
            return () => {
              'worklet';
              return 1;
            };
          });
        };
      </script>`;
      expect(resultIsIdempotent(input6)).toBe(true);

      const input7 = html`<script>
        const scrollHandler = useAnimatedScrollHandler({
          onScroll: () => {
            return useAnimatedStyle(() => {
              return 1;
            });
          },
        });
      </script>`;
      expect(resultIsIdempotent(input7)).toBe(true);

      const input8 = html`<script>
        const scrollHandler = useAnimatedScrollHandler({
          onScroll: () => {
            return useAnimatedScrollHandler({
              onScroll: () => {
                return 1;
              },
            });
          },
        });
      </script>`;
      expect(resultIsIdempotent(input8)).toBe(true);

      const input9 = html`<script>
        Gesture.Pan.onStart(
          useAnimatedStyle(() => {
            return () => {
              'worklet';
              Gesture.Pan.onStart(() => {
                'worklet';
                return 1;
              });
            };
          })
        );
      </script>`;
      expect(resultIsIdempotent(input9)).toBe(true);
    });
  });

  describe('for Layout Animations', () => {
    test('workletizes unchained callback functions automatically', () => {
      const input = html`<script>
        FadeIn.withCallback(() => {
          console.log('FadeIn');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes unchained callback functions automatically with new keyword', () => {
      const input = html`<script>
        new FadeIn().withCallback(() => {
          console.log('FadeIn');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects", () => {
      const input = html`<script>
        AmogusIn.withCallback(() => {
          console.log('AmogusIn');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects with new keyword", () => {
      const input = html`<script>
        new AmogusIn().withCallback(() => {
          console.log('AmogusIn');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on known chained methods before', () => {
      const input = html`<script>
        FadeIn.build().withCallback(() => {
          console.log('FadeIn with build before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on known chained methods before with new keyword', () => {
      const input = html`<script>
        new FadeIn().build().withCallback(() => {
          console.log('FadeIn with build before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects on known chained methods before", () => {
      const input = html`<script>
        AmogusIn.build().withCallback(() => {
          console.log('AmogusIn with build before');
        });
      </script>`;
      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects on known chained methods before with new keyword", () => {
      const input = html`<script>
        new AmogusIn().build().withCallback(() => {
          console.log('AmogusIn with build before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on known chained methods after', () => {
      const input = html`<script>
        FadeIn.withCallback(() => {
          console.log('FadeIn with build after');
        }).build();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on known chained methods after with new keyword', () => {
      const input = html`<script>
        new FadeIn()
          .withCallback(() => {
            console.log('FadeIn with build after');
          })
          .build();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown chained methods before", () => {
      const input = html`<script>
        FadeIn.AmogusIn().withCallback(() => {
          console.log('FadeIn with AmogusIn before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown chained methods before with new keyword", () => {
      const input = html`<script>
        new FadeIn().AmogusIn().withCallback(() => {
          console.log('FadeIn with AmogusIn before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects chained with known objects", () => {
      const input = html`<script>
        AmogusIn.FadeIn().withCallback(() => {
          console.log('AmogusIn with FadeIn after');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects chained with known objects with new keyword", () => {
      const input = html`<script>
        new AmogusIn().FadeIn().withCallback(() => {
          console.log('AmogusIn with FadeIn after');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on unknown objects chained after', () => {
      const input = html`<script>
        FadeIn.withCallback(() => {
          console.log('FadeIn with AmogusIn after');
        }).AmogusIn();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on unknown objects chained after with new keyword', () => {
      const input = html`<script>
        new FadeIn()
          .withCallback(() => {
            console.log('FadeIn with AmogusIn after');
          })
          .AmogusIn();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects with known object chained after", () => {
      const input = html`<script>
        AmogusIn.withCallback(() => {
          console.log('AmogusIn with FadeIn before');
        }).FadeIn();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test("doesn't workletize callback functions on unknown objects with known object chained after with new keyword", () => {
      const input = html`<script>
        new AmogusIn()
          .withCallback(() => {
            console.log('AmogusIn with FadeIn before');
          })
          .FadeIn();
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on longer chains of known objects', () => {
      const input = html`<script>
        FadeIn.build()
          .duration()
          .withCallback(() => {
            console.log('FadeIn with build');
          });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on longer chains of known objects with new keyword', () => {
      const input = html`<script>
        new FadeIn()
          .build()
          .duration()
          .withCallback(() => {
            console.log('FadeIn with build');
          });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });
  });

  describe('for debugging', () => {
    test("doesn't inject version for worklets in production builds", () => {
      const input = html`<script>
        const foo = useAnimatedStyle(() => {
          const x = 1;
        });
      </script>`;

      const current = process.env.BABEL_ENV;
      process.env.BABEL_ENV = 'production';
      const { files } = runPlugin(input);
      process.env.BABEL_ENV = current;
      expect(files).toHaveLength(1);
      expect(files[0].content).not.toContain('__pluginVersion');
      expect(files[0].content).toMatchSnapshot();
    });

    test('throws a tagged exception when worklet processing fails', () => {
      const input = html`<script>
        const handler = useAnimatedScrollHandler({ ...handlers });
      </script>`;

      expect(() => runPlugin(input)).toThrow('[Worklets]');
    });
  });

  describe('for worklet nesting', () => {
    test('transpiles nested worklets', () => {
      const input = html`<script>
        const foo = () => {
          'worklet';
          const bar = () => {
            'worklet';
            console.log('bar');
          };
          bar();
        };
      </script>`;

      const { code, files } = runPlugin(input, {});
      expect(files).toHaveLength(2);
      expect(countOccurrences(code, REQUIRE_PREFIX)).toBe(1);
      expect(code).toMatchSnapshot();
    });

    test('transpiles nested worklets with depth 3', () => {
      const input = html`<script>
        const foo = () => {
          'worklet';
          const bar = () => {
            'worklet';
            const foobar = () => {
              'worklet';
              console.log('foobar');
            };
          };
          bar();
        };
      </script>`;

      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(3);
      expect(countOccurrences(code, REQUIRE_PREFIX)).toBe(1);
      expect(code).toMatchSnapshot();
    });

    test('transpiles nested worklets embedded in runOnJS in runOnUI', () => {
      const input = html`<script>
        runOnUI(() => {
          console.log('Hello from UI thread');
          runOnJS(() => {
            'worklet';
            console.log('Hello from JS thread');
          })();
        })();
      </script>`;
      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(2);
      expect(code).toMatchSnapshot();
    });

    test('transpiles nested worklets embedded in runOnUI in runOnJS in runOnUI', () => {
      const input = html`<script>
        runOnUI(() => {
          console.log('Hello from UI thread');
          runOnJS(() => {
            'worklet';
            console.log('Hello from JS thread');
            runOnUI(() => {
              console.log('Hello from UI thread again');
            })();
          })();
        })();
      </script>`;
      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(3);
      expect(code).toMatchSnapshot();
    });

    test('transpiles worklets with functions defined on UI thread to run them on JS', () => {
      const input = html`<script>
        runOnUI(() => {
          const a = () => {
            'worklet';
            console.log('Good morning from JS thread!');
          };
          const b = () => {
            'worklet';
            console.log('Good afternoon from JS thread');
          };
          const func = Math.random() < 0.5 ? a : b;
          runOnJS(func)();
        })();
      </script>`;
      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(3);
      expect(code).toMatchSnapshot();
    });
  });

  describe('for generators', () => {
    test('makes a generator worklet factory', () => {
      const input = html`<script>
        function* foo() {
          'worklet';
          yield 'hello';
          yield 'world';
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/const foo = function\* ?\(\) \{/);
      expect(files[0].content).toMatch(/yield (['"])hello\1;/);
      expect(files[0].content).toMatch(/yield (['"])world\1;/);
    });
  });

  describe('for async functions', () => {
    test('makes an async worklet factory', () => {
      const input = html`<script>
        async function foo() {
          'worklet';
          await Promise.resolve();
        }
      </script>`;

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/const foo = async function ?\(\) \{/);
      expect(files[0].content).toContain('await Promise.resolve();');
    });
  });

  describe('for referenced worklets', () => {
    test('workletizes ArrowFunctionExpression on its VariableDeclarator', () => {
      const input = html`<script>
        let styleFactory = () => ({});
        const animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes ArrowFunctionExpression on its AssignmentExpression', () => {
      const input = html`<script>
        let styleFactory;
        styleFactory = () => ({});
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes ArrowFunctionExpression only on last AssignmentExpression', () => {
      const input = html`<script>
        let styleFactory;
        styleFactory = () => 1;
        styleFactory = () => 'AssignmentExpression';
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('AssignmentExpression');
      expect(code).toMatchSnapshot();
    });

    test('workletizes FunctionExpression on its VariableDeclarator', () => {
      const input = html`<script>
        let styleFactory = function () {
          return {};
        };
        const animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes FunctionExpression on its AssignmentExpression', () => {
      const input = html`<script>
        let styleFactory;
        styleFactory = function () {
          return {};
        };
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes FunctionExpression only on last AssignmentExpression', () => {
      const input = html`<script>
        let styleFactory;
        styleFactory = function () {
          return 1;
        };
        styleFactory = function () {
          return 'AssignmentExpression';
        };
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('AssignmentExpression');
      expect(code).toMatchSnapshot();
    });

    test('workletizes FunctionDeclaration', () => {
      const input = html`<script>
        function styleFactory() {
          return {};
        }
        const animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes ObjectExpression on its VariableDeclarator', () => {
      const input = html`<script>
        let handler = {
          onScroll: () => {},
        };
        const scrollHandler = useAnimatedScrollHandler(handler);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes ObjectExpression on its AssignmentExpression', () => {
      const input = html`<script>
        let handler;
        handler = {
          onScroll: () => {},
        };
        const scrollHandler = useAnimatedScrollHandler(handler);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes ObjectExpression only on last AssignmentExpression', () => {
      const input = html`<script>
        let handler;
        handler = {
          onScroll: () => 1,
        };
        handler = {
          onScroll: () => 'AssignmentExpression',
        };
        const scrollHandler = useAnimatedScrollHandler(handler);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('AssignmentExpression');
      expect(code).toMatchSnapshot();
    });

    test('prefers FunctionDeclaration over AssignmentExpression', () => {
      const input = html`<script>
        function styleFactory() {
          return 'FunctionDeclaration';
        }
        styleFactory = () => 'AssignmentExpression';
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;
      const { code, files } = runPlugin(input);

      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('FunctionDeclaration');
      expect(code).toMatchSnapshot();
    });

    test('prefers AssignmentExpression over VariableDeclarator', () => {
      // This is an anti-pattern, but let's at least have a defined behavior here.
      const input = html`<script>
        let styleFactory = () => 1;
        styleFactory = () => 'AssignmentExpression';
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('AssignmentExpression');
      expect(code).toMatchSnapshot();
    });

    test('workletizes in immediate scope', () => {
      const input = html`<script>
        let styleFactory = () => ({});
        animatedStyle = useAnimatedStyle(styleFactory);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes in nested scope', () => {
      const input = html`<script>
        function outerScope() {
          let styleFactory = () => ({});
          function innerScope() {
            animatedStyle = useAnimatedStyle(styleFactory);
          }
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes assignments that appear after the worklet is used', () => {
      const input = html`<script>
        let styleFactory = () => ({});
        animatedStyle = useAnimatedStyle(styleFactory);
        styleFactory = () => {
          return 'AssignmentAfterUse';
        };
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('AssignmentAfterUse');
      expect(code).toMatchSnapshot();
    });

    test('workletizes multiple referencing', () => {
      const input = html`<script>
        const secondReference = () => ({});
        const firstReference = secondReference;
        const animatedStyle = useAnimatedStyle(firstReference);
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes recursion', () => {
      const input = html`<script>
        function recursiveWorklet() {
          if (!globalThis._WORKLET) {
            runOnUI(recursiveWorklet)();
          }
        }
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });
  });
});

describe('babel plugin core', () => {
  function runCorePlugin(
    input: string,
    pluginOpts: PluginOptions = {},
    transformOpts: TransformOptions = {}
  ): RunResult {
    capturedFiles.length = 0;
    nativelyEmittedFiles().length = 0;
    const code = transformWithPlugin(
      input,
      transformOpts,
      pluginOpts,
      TEST_LOCATION
    );
    return { code, files: emittedFiles() };
  }

  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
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
      const result = runCorePlugin(input);
      expect(result.files).toHaveLength(1);
      expect(result.code).toMatchSnapshot();
      expect(result.files[0].content).toMatchSnapshot();
    });
  });

  describe('closure handling', () => {
    test('does not capture default globals', () => {
      const input = html`<script>
        function f() {
          'worklet';
          console.log('hi');
          return Math.random();
        }
      </script>`;

      const result = runCorePlugin(input);
      expect(workletText(result)).toMatchSnapshot();
    });

    test('does not capture navigator', () => {
      const input = html`<script>
        function f() {
          'worklet';
          return navigator.gpu;
        }
      </script>`;

      const result = runCorePlugin(input);
      expect(workletText(result)).toMatchSnapshot();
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

      const result = runCorePlugin(input);
      expect(workletText(result)).toMatchSnapshot();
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

      const result = runCorePlugin(input);
      expect(workletText(result)).toMatchSnapshot();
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

      const result = runCorePlugin(input);
      expect(workletText(result)).toMatchSnapshot();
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

      const result = runCorePlugin(input);
      expect(result.code).toMatchSnapshot();
      expect(result.files[0].content).toMatchSnapshot();
    });
  });

  describe('autoworkletization of runtime APIs', () => {
    function factoryCount(input: string): number {
      const result = runCorePlugin(input);
      return result.files.length;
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
      const output = workletText(runCorePlugin(input));
      expect(output).toContain('return 2');
      expect(output).not.toContain('return 1');
    });
  });

  describe('class methods', () => {
    test('workletizes an instance method with a worklet directive', () => {
      const input = html`<script>
        class Registry {
          notify(name) {
            'worklet';
            return name;
          }
        }
      </script>`;

      const result = runCorePlugin(input);
      expect(result.files).toHaveLength(1);
      expect(result.code).toContain('notify =');
      expect(workletText(result)).toContain('return name');
    });

    test('workletizes a static method with a worklet directive', () => {
      const input = html`<script>
        class Registry {
          static notify(name) {
            'worklet';
            return name;
          }
        }
      </script>`;

      const result = runCorePlugin(input);
      expect(result.files).toHaveLength(1);
      expect(result.code).toContain('static notify =');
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

      const text = workletText(runCorePlugin(input));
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

      const { code } = runCorePlugin(input);
      expect(code).toMatch(/static foo =/);
      expect(code).toMatch(/\[bar\] =/);
    });

    test('does not workletize a method without a worklet directive', () => {
      const input = html`<script>
        class Registry {
          notify(name) {
            return name;
          }
        }
      </script>`;

      expect(runCorePlugin(input).files).toHaveLength(0);
    });

    test('does not workletize accessors and constructors', () => {
      const input = html`<script>
        class Registry {
          constructor() {
            'worklet';
          }
          get name() {
            'worklet';
            return 'registry';
          }
          set name(value) {
            'worklet';
          }
        }
      </script>`;

      expect(runCorePlugin(input).files).toHaveLength(0);
    });
  });

  describe('autoworkletization of shared transition callbacks', () => {
    function factoryCount(input: string): number {
      return runCorePlugin(input).files.length;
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

  describe('object method names', () => {
    function workletFiles(input: string) {
      return runCorePlugin(input, {})
        .files.map((file) => file.content)
        .join('\n');
    }

    test('renames an object method worklet that shares its name with a captured binding', () => {
      const text = workletFiles(
        "const f = (x) => x + 1;\nconst o = {\n  f(x) {\n    'worklet';\n    return f(x);\n  },\n};\n"
      );
      expect(text).toMatch(/const _f = function\s*\(x\)/);
      expect(text).toMatch(/return f\(x\)/);
    });

    test('renames an object method worklet that shares its name with a forwarded import', () => {
      const text = workletFiles(
        "import { f } from 'react-native-worklets';\nconst o = {\n  f(x) {\n    'worklet';\n    return f(x);\n  },\n};\n"
      );
      expect(text).toMatch(/const _f = function\s*\(x\)/);
      expect(text).toMatch(/return f\(x\)/);
    });

    test('does not rename an object method worklet to a global it reads', () => {
      const text = workletFiles(
        "const f = (x) => x + 1;\nconst o = {\n  f(x) {\n    'worklet';\n    return f(x) + _f;\n  },\n};\n"
      );
      expect(text).toMatch(/const __f = function\s*\(x\)/);
    });

    test('renames an object method worklet to avoid a name its parameter default reads', () => {
      const text = workletFiles(
        "const o = {\n  fetch(x = fetch) {\n    'worklet';\n    return x;\n  },\n};\n"
      );
      expect(text).toMatch(/const _fetch = function\s*\(x = fetch\)/);
    });

    test('keeps the name of a recursive worklet', () => {
      const text = workletFiles(
        "function countdown(n) {\n  'worklet';\n  return n > 0 ? countdown(n - 1) : 0;\n}\n"
      );
      expect(text).toMatch(/const countdown = function/);
      expect(text).toMatch(/countdown\(n - 1\)/);
    });

    test('keeps a computed key of an object method worklet', () => {
      const { code } = runCorePlugin(
        "const key = 'foo';\nconst o = {\n  [key]() {\n    'worklet';\n    return 1;\n  },\n};\n",
        {}
      );
      expect(code).toMatch(/\[key\]:/);
    });
  });

  describe('worklet files', () => {
    test('end with a source map of the worklet', () => {
      const { files } = runCorePlugin(
        "function foo() {\n  'worklet';\n  return 1;\n}\n",
        {}
      );
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/\/\/# workletSourceMap=\S+\s*$/);
    });
  });

  describe('worklet hash', () => {
    function workletHashes(input: string, filename = TEST_LOCATION) {
      const { files } = runCorePlugin(
        input,
        {},
        {
          filename: path.join(__dirname, filename),
          parserOpts: filename.endsWith('.ts')
            ? { plugins: ['typescript'] }
            : undefined,
        }
      );
      const output = files.map((file) => file.content).join('\n');
      return [...output.matchAll(/__workletHash\s*=\s*(0x[\da-f]+|\d+)/gi)].map(
        (match) => Number(match[1])
      );
    }

    function workletHash(input: string, filename = TEST_LOCATION) {
      const hashes = workletHashes(input, filename);
      expect(hashes).toHaveLength(1);
      return hashes[0];
    }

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

    test('separates a recursive function from an object method calling a global of the same name', () => {
      const hashes = workletHashes(
        "const a = function parseInt(x) {\n  'worklet';\n  return x ? parseInt(x - 1) : 7;\n};\nconst o = {\n  parseInt(x) {\n    'worklet';\n    return x ? parseInt(x - 1) : 7;\n  },\n};\n"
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

    test('gives class method worklets the same hashes in both plugins', () => {
      const hashes = workletHashes(
        "const bar = 'k';\nclass C {\n  parseInt(x) {\n    'worklet';\n    return x ? parseInt(x - 1) : 7;\n  }\n  static foo(x) {\n    'worklet';\n    return x;\n  }\n  [bar](x) {\n    'worklet';\n    return x;\n  }\n}\n"
      );
      expect(hashes).toEqual([9907725056628, 10580324566725, 10592212450029]);
    });

    test('orders forwarded import names by UTF-16 code units', () => {
      const hashes = workletHashes(
        "import { \u{10400}, \uFF21 } from 'react-native-worklets';\nconst w = () => {\n  'worklet';\n  return [\u{10400}, \uFF21];\n};\n"
      );
      expect(hashes).toEqual([16370015007565]);
    });

    test('changes the hash when the worklet body changes', () => {
      const before = workletHash(
        "function foo() {\n  'worklet';\n  return 1;\n}\n"
      );
      const after = workletHash(
        "function foo() {\n  'worklet';\n  return 2;\n}\n"
      );
      expect(after).not.toBe(before);
    });

    test('changes the hash when a parameter changes', () => {
      const before = workletHash(
        "function foo(x) {\n  'worklet';\n  return 1;\n}\n"
      );
      const after = workletHash(
        "function foo(y) {\n  'worklet';\n  return 1;\n}\n"
      );
      expect(after).not.toBe(before);
    });

    test('keeps the hash when the worklet moves in the file', () => {
      const before = workletHash(
        "function foo() {\n  'worklet';\n  return 1;\n}\n"
      );
      const after = workletHash(
        "\n\nfunction foo() {\n  'worklet';\n  return 1;\n}\n"
      );
      expect(after).toBe(before);
    });

    test('separates identical text that captures different variables', () => {
      const hashes = workletHashes(
        "function a(value) {\n  return () => {\n    'worklet';\n    return value;\n  };\n}\nfunction b() {\n  return () => {\n    'worklet';\n    return value;\n  };\n}\n"
      );
      expect(hashes).toHaveLength(2);
      expect(hashes[0]).not.toBe(hashes[1]);
    });

    test('changes the hash for the same code in another file', () => {
      const input = "function foo() {\n  'worklet';\n  return 1;\n}\n";
      const first = workletHash(input, 'first.js');
      const second = workletHash(input, 'nested/first.js');
      expect(second).not.toBe(first);
    });

    test('gives the same file in two Metro projects different hashes', () => {
      const input = "function foo() {\n  'worklet';\n  return 1;\n}\n";
      const hashes = ['first-app', 'second-app'].map((app) => {
        const { files } = runCorePlugin(
          input,
          {},
          {
            cwd: path.join(__dirname, app),
            filename: path.join(__dirname, app, 'src', 'App.js'),
          }
        );
        const output = files.map((file) => file.content).join('\n');
        return [
          ...output.matchAll(/__workletHash\s*=\s*(0x[\da-f]+|\d+)/gi),
        ].map((match) => Number(match[1]));
      });
      expect(hashes[0]).toHaveLength(1);
      expect(hashes[1]).toHaveLength(1);
      expect(hashes[0][0]).not.toBe(hashes[1][0]);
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
          "import { useAnimatedStyle } from 'react-native-reanimated';\nconst style = useAnimatedStyle(() => ({ width: 1 }));\n"
        )
      ).toBe(7304007199455);
      expect(
        workletHash(
          "import { useDerivedValue } from 'react-native-reanimated';\nconst value = useDerivedValue(() => 1 + 2);\n"
        )
      ).toBe(16245832944540);
    });

    test('derives the hash from the relative path and the raw function text', () => {
      const value = workletHash(
        "const text = 'zażółć';\nconst foo = () => {\n  'worklet';\n  return text;\n};\n"
      );
      expect(value).toBe(6803356437101);
    });

    test('gives the same hash for LF and CRLF line endings', () => {
      const lf = "function foo() {\n  'worklet';\n  return 1;\n}\n";
      expect(workletHash(lf.replace(/\n/g, '\r\n'))).toBe(workletHash(lf));
    });

    test('separates a self-reference from a forwarded import with the same name', () => {
      const hashes = workletHashes(
        "import { f } from 'react-native-worklets';\nconst a = function f(x) {\n  'worklet';\n  return f(x);\n};\nconst o = {\n  f(x) {\n    'worklet';\n    return f(x);\n  },\n};\n"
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

      const result = runCorePlugin(input);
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
      const result = runCorePlugin(sampleInput, {}, { envName });
      return workletText(result);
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

      const result = runCorePlugin(
        input,
        {},
        { envName: 'development', plugins: ['babel-plugin-react-compiler'] }
      );

      const notOutlinedFunction = '.map(() => null);';
      const output = result.files[0].content;

      expect(output).toMatch(notOutlinedFunction);
      expect(output).toMatchSnapshot();
    });
  });
});

describe('babel plugin in bundleMode', () => {
  function runBundleModePlugin(
    input: string,
    transformOpts: TransformOptions = {},
    pluginOpts: PluginOptions = {},
    filename: string = TEST_LOCATION
  ): RunResult {
    const code = transformWithPlugin(
      input,
      transformOpts,
      pluginOpts,
      filename
    );
    return { code, files: emittedFiles() };
  }

  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
    capturedFiles.length = 0;
    nativelyEmittedFiles().length = 0;
  });

  describe('source replacement', () => {
    test.each(['arrow', 'method'])(
      'does not shadow forwarded imports with the closure-free %s worklet binding',
      (kind) => {
        const name = kind === 'arrow' ? 'testJs1' : 'read';
        const body = `{ 'worklet'; return [${name}(), _${name}()]; }`;
        const expression =
          kind === 'arrow' ? `() => ${body}` : `{ read() ${body} }.read`;
        const { files } = runBundleModePlugin(
          `
          import { first as ${name}, second as _${name} } from 'some-library';
          const f = ${expression};
        `,
          {},
          { importForwarding: { moduleNames: ['some-library'] } }
        );
        expect(files[0].content).toContain(`const __${name} =`);
        expect(files[0].content).toMatchSnapshot();
      }
    );

    test('packs captures in the same order at the call site and in the factory', () => {
      const { code, files } = runBundleModePlugin(`
        function make(z, missing, a) {
          return (suffix) => {
            'worklet';
            return [z.value, missing, a, suffix];
          };
        }
        module.exports = make;
      `);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('exports closure-free worklets without a factory call', () => {
      const { code, files } = runBundleModePlugin(`
        function factorial(n) {
          'worklet';
          return n <= 1 ? 1 : n * factorial(n - 1);
        }
        module.exports = factorial;
      `);
      expect(code).toMatch(/\.default;/);
      expect(files[0].content).not.toContain('Factory');
      expect(files[0].content).not.toContain('__closure');
    });

    test('replaces inline factory with a require to the worklet file', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runBundleModePlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });
  });

  describe('import forwarding by module name', () => {
    test.each([
      ['forwards an import of the module itself', 'some-library', true],
      [
        'does not forward an import of a subpath',
        'some-library/sub/file',
        false,
      ],
      [
        'does not forward a module that only shares the prefix',
        'some-library-extra',
        false,
      ],
    ])('%s', (_label, source, forwarded) => {
      const { files } = runBundleModePlugin(
        `
        import { value } from '${source}';
        function foo() {
          'worklet';
          return value;
        }
      `,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(files).toHaveLength(1);
      expect(files[0].content.includes(source)).toBe(forwarded);
    });

    test('does not forward a namespace import of a listed module', () => {
      const { files } = runBundleModePlugin(
        `
        import * as value from 'some-library';
        function foo() {
          'worklet';
          return value;
        }
      `,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(files).toHaveLength(1);
      expect(files[0].content.includes('some-library')).toBe(false);
    });
  });

  describe('import forwarding by relative path', () => {
    test.each([
      ['forwards in an app folder', '/app/src/screen.js', ['src'], true],
      [
        'forwards in a package folder with the same name',
        '/app/node_modules/some-lib/src/index.js',
        ['src'],
        true,
      ],
      [
        'forwards in a package matched by its name',
        '/app/node_modules/some-lib/src/index.js',
        ['some-lib'],
        true,
      ],
      [
        'ignores the folders before the last node_modules',
        '/my-app/node_modules/some-lib/index.js',
        ['my-app'],
        false,
      ],
      [
        'ignores a package before a nested node_modules',
        '/app/node_modules/outer/node_modules/inner/index.js',
        ['outer'],
        false,
      ],
      [
        'does not match part of a folder name',
        '/app/src-backup/screen.js',
        ['src'],
        false,
      ],
    ])('%s', (_label, filename, relativePaths, forwarded) => {
      const { files } = runBundleModePlugin(
        `
        import { helperValue } from './helperModule';
        function foo() {
          'worklet';
          return helperValue;
        }
      `,
        {},
        {
          importForwarding: { relativePaths },
          silenceDangerousPathsWarning: true,
        },
        filename
      );
      expect(files).toHaveLength(1);
      expect(files[0].content.includes('helperModule')).toBe(forwarded);
    });
  });

  describe('dangerous relative paths warning', () => {
    const input = `
      function foo() {
        'worklet';
        return 1;
      }
    `;

    function warningsFor(pluginOpts: PluginOptions) {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        runBundleModePlugin(input, {}, pluginOpts);
        return warn.mock.calls
          .map(([message]) => String(message))
          .filter((message) =>
            message.includes('importForwarding.relativePaths')
          );
      } finally {
        warn.mockRestore();
      }
    }

    test('warns about a path with only common folder names', () => {
      const warnings = warningsFor({
        importForwarding: { relativePaths: ['dist', 'build/esm'] },
      });
      expect(warnings).toHaveLength(2);
      expect(warnings[0]).toContain("'dist'");
      expect(warnings[0]).toContain('silenceDangerousPathsWarning');
      expect(warnings[1]).toContain("'build/esm'");
    });

    test('warns about each path only once', () => {
      expect(
        warningsFor({ importForwarding: { relativePaths: ['shared'] } })
      ).toHaveLength(1);
      expect(
        warningsFor({ importForwarding: { relativePaths: ['shared'] } })
      ).toHaveLength(0);
    });

    test('does not warn about a path with a specific folder name', () => {
      expect(
        warningsFor({ importForwarding: { relativePaths: ['my-lib/dist'] } })
      ).toHaveLength(0);
    });

    test('does not warn about a path with an empty segment', () => {
      expect(
        warningsFor({ importForwarding: { relativePaths: ['utils/'] } })
      ).toHaveLength(0);
    });

    test('does not warn when silenced', () => {
      expect(
        warningsFor({
          importForwarding: { relativePaths: ['lib'] },
          silenceDangerousPathsWarning: true,
        })
      ).toHaveLength(0);
    });
  });

  describe('worklet file emission', () => {
    test('writes one worklet file per worklet', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
        function bar() {
          'worklet';
          var y = 2;
        }
      </script>`;

      const { files } = runBundleModePlugin(input);
      expect(files).toHaveLength(2);
    });

    test('written file path matches the require path', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runBundleModePlugin(input);
      expect(files).toHaveLength(1);
      const fileBasename = path.basename(files[0].path);
      expect(code).toContain(`${REQUIRE_PREFIX}${fileBasename}"`);
      expect(code).toMatchSnapshot();
    });

    test('written closure-free file exports the worklet directly', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { files } = runBundleModePlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatchSnapshot();
    });

    test('does not emit init data', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runBundleModePlugin(input);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('does not emit stack-trace machinery', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { files } = runBundleModePlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).not.toContain('__stackDetails');
      expect(files[0].content).toMatchSnapshot();
    });

    test('emits a worklet file when cwd has no @babel/preset-typescript reachable', () => {
      const isolatedDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'worklets-isolated-cwd-')
      );
      fs.mkdirSync(path.join(isolatedDir, 'node_modules'), {
        recursive: true,
      });
      const previousCwd = process.cwd();

      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      expect(() =>
        require.resolve('@babel/preset-typescript', {
          paths: [isolatedDir],
        })
      ).toThrow();

      try {
        process.chdir(isolatedDir);
        const { files } = runBundleModePlugin(input);
        expect(files).toHaveLength(1);
      } finally {
        process.chdir(previousCwd);
        fs.rmSync(isolatedDir, { recursive: true, force: true });
      }
    });

    test('forwards closure variables from source to factory', () => {
      const input = html`<script>
        const a = 1;
        const b = 2;
        function foo() {
          'worklet';
          return a + b;
        }
      </script>`;

      const { code, files } = runBundleModePlugin(input);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('preserves workletizable library imports in the written worklet file', () => {
      const input = html`<script>
        import { foo } from 'some-library';
        function bar() {
          'worklet';
          return foo();
        }
      </script>`;

      const { code, files } = runBundleModePlugin(
        input,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
    });

    test('strips JSX dev attributes in written worklet files', () => {
      const input = html`<script>
        import { ImportedComponent } from 'react-native-worklets';

        function renderView() {
          'worklet';
          return <ImportedComponent />;
        }
      </script>`;

      const control = transformSync(input.replace(/<\/?script[^>]*>/g, ''), {
        filename: MOCK_TSX_LOCATION,
        compact: false,
        babelrc: false,
        configFile: false,
        presets: [
          ['@babel/preset-react', { runtime: 'classic', development: true }],
        ],
        envName: 'development',
      })!.code;
      expect(control).toContain('__self');
      expect(control).toContain('__source');

      const { files } = runBundleModePlugin(
        input,
        {
          presets: [
            ['@babel/preset-react', { runtime: 'classic', development: true }],
          ],
          envName: 'development',
        },
        { importForwarding: { moduleNames: ['react-native-worklets'] } },
        MOCK_TSX_LOCATION
      );
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain('return <ImportedComponent />;');
      expect(files[0].content).not.toContain('__self');
      expect(files[0].content).not.toContain('__source');
    });

    test('captures locally defined JSX components in the closure', () => {
      const input = html`<script>
        function LocalComponent() {
          return null;
        }

        function renderView() {
          'worklet';
          return <LocalComponent />;
        }
      </script>`;

      const { code } = runBundleModePlugin(
        input,
        { presets: [['@babel/preset-react', { runtime: 'classic' }]] },
        {},
        MOCK_TSX_LOCATION
      );
      expect(code).toContain('LocalComponent');
      expect(code).toMatchSnapshot();
    });

    test('rebases relative imports against the worklets directory', () => {
      const input = html`<script>
        import { foo } from './bar';
        function baz() {
          'worklet';
          return foo();
        }
      </script>`;

      const fakeFilename = '/some-library/src/file.ts';
      const { files } = runBundleModePlugin(
        input,
        {},
        { importForwarding: { relativePaths: ['some-library'] } },
        fakeFilename
      );
      const filesDirPath = path.resolve(
        path.dirname(require.resolve('react-native-worklets/package.json')),
        '.worklets'
      );
      const expected = path
        .relative(filesDirPath, '/some-library/src/bar')
        .split(path.sep)
        .join('/');
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain(`from "${expected}"`);
    });

    test('rebases relative requires inside the worklet body against the worklets directory', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          const helper = require('./helper');
          return helper.foo();
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../some-library/file.js'
      );
      const { files } = runBundleModePlugin(
        input,
        {},
        { importForwarding: { relativePaths: ['some-library'] } },
        fakeFilename
      );
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain(
        `require("../../some-library/helper")`
      );
      expect(files[0].content).toMatchSnapshot();
    });

    test('rebases relative dynamic imports inside the worklet body against the worklets directory', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          return import('./helper');
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../some-library/file.js'
      );
      const { files } = runBundleModePlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain(`import("../../some-library/helper")`);
      expect(files[0].content).toMatchSnapshot();
    });

    test('rebases relative requires from files without import forwarding', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          const helper = require('./helper');
          return helper.foo();
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../not-a-workletizable-package/src/file.ts'
      );
      const { files } = runBundleModePlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain(
        `require("../../not-a-workletizable-package/src/helper")`
      );
      expect(files[0].content).toMatchSnapshot();
    });
  });

  describe('nested worklets', () => {
    test('extracts each nested worklet into its own file', () => {
      const input = html`<script>
        const foo = function () {
          'worklet';
          const bar = function () {
            'worklet';
            return 1;
          };
          return bar();
        };
      </script>`;

      const { code, files } = runBundleModePlugin(input);
      expect(files).toHaveLength(2);
      const sourceRequires = countOccurrences(code, REQUIRE_PREFIX);
      expect(sourceRequires).toBe(1);
      const outerFile = files.find((f) => code.includes(path.basename(f.path)));
      assert(outerFile);
      expect(code).toMatchSnapshot();
      expect(outerFile.content).toMatchSnapshot();
    });

    test('writes the inner worklet file before the outer one', () => {
      // Inner factory must be on disk before the outer one references it via require().
      const input = html`<script>
        const foo = function () {
          'worklet';
          const bar = function () {
            'worklet';
            return 1;
          };
          return bar();
        };
      </script>`;

      const { code, files } = runBundleModePlugin(input);
      assert(files.length === 2);
      const outerFile = files.find((f) => code.includes(path.basename(f.path)));
      assert(outerFile);
      expect(files[files.length - 1]).toBe(outerFile);
    });
  });

  describe('bail-out on already-generated worklet files', () => {
    test('does not re-process a file inside the .worklets directory', () => {
      const generatedFilename = path.join(
        path.dirname(require.resolve('react-native-worklets/package.json')),
        '.worklets',
        '12345.js'
      );
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runBundleModePlugin(
        input,
        {},
        {},
        generatedFilename
      );
      expect(files).toHaveLength(0);
      expect(code).not.toContain(REQUIRE_PREFIX);
    });

    test('autoworkletization fires before emitting a file', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          scheduleOnUI(() => {
            return 1;
          });
        }
      </script>`;

      const { files: firstPass } = runBundleModePlugin(input);
      assert(firstPass.length >= 1);
      const outerFile = firstPass[firstPass.length - 1];

      const { code: rePassedCode } = runBundleModePlugin(
        outerFile.content,
        {},
        {},
        outerFile.path
      );

      expect(rePassedCode).toContain(REQUIRE_PREFIX);
    });
  });
});
