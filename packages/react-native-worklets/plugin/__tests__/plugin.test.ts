import type { TransformOptions } from '@babel/core';
import { transformSync } from '@babel/core';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { strict as assert } from 'assert';
import { html } from 'code-tag';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { join } from 'path';
import gestureHandlerConfig from 'react-native-gesture-handler/autoworkletization';
import { runInNewContext } from 'vm';

import reanimatedConfig from '../../../react-native-reanimated/autoworkletization';
import { version as packageVersion } from '../../package.json';
import type { PluginOptions } from '../index';
import plugin from '../index';
import {
  generatedModules,
  INLINE_MODULE_PREFIX,
  redactGeneratedModules,
  stripWorkletSourceMaps,
} from '../jest/inlineModules';
import { countOccurrences } from '../jest/pluginTestUtils';

const MOCK_LOCATION = join(__dirname, 'dev', 'null');
const REQUIRE_PREFIX = `require("${INLINE_MODULE_PREFIX}`;
const TEST_LOCATION = 'test.js';
const MOCK_TSX_LOCATION = 'test.tsx';
const WORKLET_MODULE_DIRECTIVE = /^["']worklet-module["'];/;

const libraryConfigs = [reanimatedConfig, gestureHandlerConfig];

type GeneratedModule = { specifier: string; content: string };

type RunResult = {
  code: string;
  modules: GeneratedModule[];
};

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
    caller: { name: 'test', supportsInlineModules: true },
    compact: false,
    babelrc: false,
    configFile: false,
    ...transformOpts,
    plugins: [
      ...(transformOpts.plugins || []),
      [plugin, { autoworkletization: libraryConfigs, ...pluginOpts }],
    ],
  });
  assert(transformed);
  return stripWorkletSourceMaps(transformed.code ?? '');
}

function runPlugin(
  input: string,
  transformOpts: TransformOptions = {},
  pluginOpts: PluginOptions = {},
  filename: string = MOCK_LOCATION
) {
  const code = transformWithPlugin(input, transformOpts, pluginOpts, filename);
  return {
    code,
    files: generatedModules(code).map((module) => ({
      path: module.specifier,
      content: module.content,
    })),
  };
}

function workletText(result: RunResult): string {
  return result.modules.map((m) => m.content).join('\n');
}

describe('babel plugin', () => {
  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
  });

  describe('independent of output formatting', () => {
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
        /(\[(['"])foo\2\]|(['"])foo\3): require\("[^"]+"\)\.default/
      );
    });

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
      expect(code).toMatch(/const onBegin = require\("[^"]+"\)\.default;/);
      expect(code).toMatch(
        /useTapGesture\(\{\s*numberOfTaps: 2,\s*onBegin(: onBegin)?\s*\}\)/
      );
    });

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

  describe('generally', () => {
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
  });

  describe('for DirectiveLiterals', () => {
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
  });

  describe('for object hooks', () => {
    test('supports empty object in useAnimatedScrollHandler', () => {
      const input = html`<script>
        useAnimatedScrollHandler({});
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(0);
      expect(code).toMatchSnapshot();
    });
  });

  describe('for react-native-gesture-handler', () => {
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

  describe('generally', () => {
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

      const { code, files } = runPlugin(
        input,
        {},
        {},
        join(__dirname, 'source.js')
      );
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
        join(__dirname, 'node_modules', 'library', 'source.js')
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

      const { code, files } = runPlugin(
        input,
        {},
        {},
        join(__dirname, '-source.js')
      );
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

    test('workletizes callback functions on unknown chained methods before', () => {
      const input = html`<script>
        FadeIn.AmogusIn().withCallback(() => {
          console.log('FadeIn with AmogusIn before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('workletizes callback functions on unknown chained methods before with new keyword', () => {
      const input = html`<script>
        new FadeIn().AmogusIn().withCallback(() => {
          console.log('FadeIn with AmogusIn before');
        });
      </script>`;

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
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

    test('transpiles nested worklets embedded in scheduleOnMain in scheduleOnUI', () => {
      const input = html`<script>
        scheduleOnUI(() => {
          console.log('Hello from UI thread');
          scheduleOnMain(() => {
            'worklet';
            console.log('Hello from JS thread');
          });
        });
      </script>`;
      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(2);
      expect(code).toMatchSnapshot();
    });

    test('transpiles nested worklets embedded in scheduleOnUI in scheduleOnMain in scheduleOnUI', () => {
      const input = html`<script>
        scheduleOnUI(() => {
          console.log('Hello from UI thread');
          scheduleOnMain(() => {
            'worklet';
            console.log('Hello from JS thread');
            scheduleOnUI(() => {
              console.log('Hello from UI thread again');
            });
          });
        });
      </script>`;
      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(3);
      expect(code).toMatchSnapshot();
    });

    test('transpiles worklets with functions defined on UI thread to run them on JS', () => {
      const input = html`<script>
        scheduleOnUI(() => {
          const a = () => {
            'worklet';
            console.log('Good morning from JS thread!');
          };
          const b = () => {
            'worklet';
            console.log('Good afternoon from JS thread');
          };
          const func = Math.random() < 0.5 ? a : b;
          scheduleOnMain(func);
        });
      </script>`;
      const { code, files } = runPlugin(input, {});

      expect(files).toHaveLength(3);
      expect(code).toMatchSnapshot();
    });
  });

  describe('for generators', () => {});

  describe('for async functions', () => {});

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
          if (globalThis.__RUNTIME_KIND === 1) {
            scheduleOnUI(recursiveWorklet);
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
    const code = transformWithPlugin(
      input,
      transformOpts,
      pluginOpts,
      TEST_LOCATION
    );
    return { code, modules: generatedModules(code) };
  }

  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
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
      expect(result.modules).toHaveLength(1);
      expect(redactGeneratedModules(result.code)).toMatchSnapshot();
      expect(result.modules[0].content).toMatchSnapshot();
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
      expect(redactGeneratedModules(result.code)).toMatchSnapshot();
      expect(result.modules[0].content).toMatchSnapshot();
    });
  });

  describe('autoworkletization config', () => {
    function moduleCount(
      input: string,
      autoworkletization?: PluginOptions['autoworkletization']
    ): number {
      return runCorePlugin(input, { autoworkletization }).modules.length;
    }

    test.each([
      ['useAnimatedStyle', 'useAnimatedStyle(() => ({}));'],
      ['useTapGesture', 'useTapGesture({ onBegin: () => {} });'],
      ['gesture chain', 'Gesture.Tap().onEnd(() => {});'],
      ['layout animation chain', 'FadeIn.withCallback(() => {});'],
    ])('does not know %s without a config', (_name, input) => {
      expect(moduleCount(input)).toBe(0);
      expect(moduleCount(input, libraryConfigs)).toBe(1);
    });

    test('keeps the Worklets functions without a config and next to one', () => {
      const input = 'scheduleOnUI(() => {});';
      expect(moduleCount(input)).toBe(1);
      expect(moduleCount(input, libraryConfigs)).toBe(1);
    });

    test.each([
      ['function', 'foo(0, () => {});', 1],
      ['function', 'foo(() => {}, 0);', 0],
      ['function', 'foo(0);', 0],
      ['function', 'foo(0, { a: () => {} });', 0],
      ['function', 'const bar = () => {}; foo(0, bar);', 1],
      ['function', 'lib.foo(0, () => {});', 1],
      ['object', 'foo(0, { a: () => {}, b() {} });', 2],
      ['object', 'foo(0, () => {});', 0],
      ['object', 'const bar = { a: () => {} }; foo(0, bar);', 1],
      ['functionOrObject', 'foo(0, () => {});', 1],
      ['functionOrObject', 'foo(0, { a: () => {} });', 1],
    ] as const)("applies '%s' to %s", (argument, input, expected) => {
      expect(
        moduleCount(input, [{ functions: { foo: { 1: argument } } }])
      ).toBe(expected);
    });

    test.each([
      [['a'], 'foo({ a: () => {}, b: () => {} });', 1],
      [['a', 'b'], 'foo({ a: () => {}, b() {} });', 2],
      ['all' as const, 'foo({ ...rest, a: () => {}, b() {} });', 2],
      ['all' as const, 'foo({ 0: () => {}, 1() {}, "2": () => {} });', 3],
      [['1'], 'foo({ 0: () => {}, 1() {} });', 1],
      ['all' as const, 'const bar = { a: () => {} }; foo(bar);', 0],
    ])('applies the keys %j to %s', (keys, input, expected) => {
      expect(
        moduleCount(input, [{ functions: { foo: { 0: { keys } } } }])
      ).toBe(expected);
    });

    test('adds up configs of the same function', () => {
      const input = 'foo(() => {}, () => {});';
      const first = { functions: { foo: { 0: 'function' as const } } };
      const second = { functions: { foo: { 1: 'function' as const } } };
      expect(moduleCount(input, [first])).toBe(1);
      expect(moduleCount(input, [first, second])).toBe(2);
    });

    test.each([
      ['Builder.on(() => {});', 1],
      ['Builder().on(() => {});', 1],
      ['new Builder().on(() => {});', 1],
      ['Builder.a().b(1).on(() => {});', 1],
      ['Builder.on(() => {}).on(() => {});', 2],
      ['const cb = () => {}; Builder.on(cb);', 1],
      ['Lib.Builder.on(() => {});', 0],
      ['Other.on(() => {});', 0],
      ['Builder.off(() => {});', 0],
      ['Scoped.Builder().on(() => {});', 1],
      ['Scoped.Other().on(() => {});', 0],
    ])('matches the chain %s', (input, expected) => {
      expect(
        moduleCount(input, [
          {
            chains: [
              { roots: ['Builder', 'Scoped.Builder'], callbacks: ['on'] },
            ],
          },
        ])
      ).toBe(expected);
    });

    test('matches a chain with many calls', () => {
      const input = `Builder.make()${'.next()'.repeat(100)}.on(() => {});`;
      expect(
        moduleCount(input, [
          { chains: [{ roots: ['Builder.make'], callbacks: ['on'] }] },
        ])
      ).toBe(1);
    });

    test('does not mistake names of Object.prototype for config entries', () => {
      expect(moduleCount('toString(() => {}); a.constructor(() => {});')).toBe(
        0
      );
    });

    test.each([
      [{}, '`autoworkletization` should be an array'],
      [[null], '`autoworkletization[0]` should be an object'],
      [new Array(1), '`autoworkletization[0]` should be an object'],
      [
        [{ chains: new Array(1) }],
        '`autoworkletization[0].chains[0]` should be an object',
      ],
      [
        [{ chains: [{ roots: new Array(1), callbacks: [] }] }],
        '`autoworkletization[0].chains[0].roots` should be an array of strings',
      ],
      [[{ hooks: {} }], "has the key 'hooks'"],
      [
        [{ functions: { foo: 'function' } }],
        '`autoworkletization[0].functions.foo` should be an object',
      ],
      [
        [{ functions: { foo: { first: 'function' } } }],
        "`autoworkletization[0].functions.foo` should be an object with argument indices as keys, but it has the key 'first'",
      ],
      [
        [{}, { functions: { foo: { 0: 'worklet' } } }],
        '`autoworkletization[1].functions.foo[0]` should be',
      ],
      [
        [{ functions: { foo: { 0: { keys: 'some' } } } }],
        '`autoworkletization[0].functions.foo[0]` should be',
      ],
      [
        [{ chains: [{ roots: ['Foo'] }] }],
        '`autoworkletization[0].chains[0].callbacks` should be an array of strings',
      ],
    ])('rejects the invalid config %j', (config, message) => {
      expect(() =>
        moduleCount(
          'foo();',
          config as unknown as PluginOptions['autoworkletization']
        )
      ).toThrow(message);
    });
  });

  describe('autoworkletization of runtime APIs', () => {
    function factoryCount(input: string): number {
      const result = runCorePlugin(input);
      return result.modules.length;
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
      expect(result.modules).toHaveLength(1);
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
      expect(result.modules).toHaveLength(1);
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

      expect(runCorePlugin(input).modules).toHaveLength(0);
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

      expect(runCorePlugin(input).modules).toHaveLength(0);
    });
  });

  describe('autoworkletization of shared transition callbacks', () => {
    function factoryCount(input: string): number {
      return runCorePlugin(input).modules.length;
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
      {
        name: 'a callback referenced by name',
        input: html`<script>
          const onEnd = (finished) => {};
          SharedTransition.duration(300).withCallback(onEnd);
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
    ])('does not workletize $name', ({ input }) => {
      expect(factoryCount(input)).toBe(0);
    });
  });

  describe('object method names', () => {
    function workletFiles(input: string) {
      return runCorePlugin(input, {})
        .modules.map((module) => module.content)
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

  describe('without worklets', () => {
    test('leaves code untouched and emits no factory', () => {
      const input = html`<script>
        function foo() {
          var x = 1;
        }
      </script>`;

      const result = runCorePlugin(input);
      expect(result.modules).toHaveLength(0);
      expect(redactGeneratedModules(result.code)).toMatchSnapshot();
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
      const output = result.modules[0].content;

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
    return { code, modules: generatedModules(code) };
  }

  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
  });

  describe('names reserved by Metro', () => {
    test('keeps relative imports and requires relative to the original file', () => {
      const { modules } = runBundleModePlugin(
        "import { x } from './a'; function f() { 'worklet'; return x + require('./b'); }",
        {},
        {},
        'react-native-worklets/src/test.ts'
      );
      const content = modules[0].content;
      expect(content).toMatch(/from ['"]\.\/a['"]/);
      expect(content).toMatch(/require\(['"]\.\/b['"]\)/);
    });

    function executeModule(
      source: string,
      dependency: object = { helper: () => 42 }
    ) {
      return loadModule(source, dependency).default;
    }

    function loadModule(source: string, dependency: object = {}) {
      const output = transformSync(source, {
        configFile: false,
        babelrc: false,
        plugins: ['@babel/plugin-transform-modules-commonjs'],
      });
      assert(output?.code);
      const exports = {} as { default: (...args: unknown[]) => unknown };
      const load = (request: string): object => {
        if (!request.startsWith(INLINE_MODULE_PREFIX)) {
          return dependency;
        }
        const [nested] = generatedModules(`"${request}"`);
        return loadModule(nested.content, dependency);
      };
      runInNewContext(
        `(function(global, require, module, exports) { ${output.code} })`,
        {}
      )({}, load, { id: 17 }, exports);
      return exports;
    }

    test.each(['module', 'exports', 'global', 'require'])(
      'preserves recursive references to %s',
      (name) => {
        const { modules } = runBundleModePlugin(
          `function ${name}(n) { 'worklet'; return n ? ${name}(n - 1) : ${name}; }`
        );
        const worklet = executeModule(modules[0].content);
        expect(worklet(1)).toBe(worklet);
      }
    );

    test.each(['some-library', './local'])(
      'forwards reserved import aliases from %s',
      (source) => {
        const { modules } = runBundleModePlugin(
          `import { helper as module } from '${source}'; function f() { 'worklet'; return module(); }`,
          {},
          { importForwarding: { moduleNames: ['some-library'] } },
          'react-native-worklets/src/test.ts'
        );
        expect(modules[0].content).toContain(source);
        const worklet = executeModule(modules[0].content);
        expect(worklet()).toBe(42);
        expect(worklet).toHaveProperty('__moduleId', 17);
      }
    );

    test.each(['module', 'exports', 'global', 'require'])(
      'keeps the import named %s live without renaming local bindings',
      (name) => {
        const { modules } = runBundleModePlugin(
          `import { value as ${name} } from 'some-library';
          function read(_${name}) {
            'worklet';
            const shadow = (${name}) => ${name};
            return [{ ${name} }.${name}, shadow(3), _${name}];
          }`,
          {},
          { importForwarding: { moduleNames: ['some-library'] } }
        );
        const dependency = { value: 1 };
        const read = executeModule(modules[0].content, dependency);
        expect(read(4)).toEqual([1, 3, 4]);
        dependency.value = 2;
        expect(read(4)).toEqual([2, 3, 4]);
        expect(read).toHaveProperty('__moduleId', 17);
      }
    );

    test('preserves the shorthand key and shadowed parameter when renaming an import', () => {
      const { modules } = runBundleModePlugin(
        `import { value as global } from 'some-library';
        function read() {
          'worklet';
          const shadow = (global) => global;
          return { global, local: shadow(3) };
        }`,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(modules[0].content).toMatchSnapshot();
    });

    test('keeps default and named imports live in a worklet with captures', () => {
      const { modules } = runBundleModePlugin(
        `import module, { value as exports } from './values';
        function make(offset) {
          return () => { 'worklet'; return module + exports + offset; };
        }`,
        {},
        {},
        'react-native-worklets/src/test.ts'
      );
      expect(modules[0].content).toMatchSnapshot();
      const dependency = { __esModule: true, default: 1, value: 2 };
      const read = executeModule(
        modules[0].content,
        dependency
      )([3]) as () => number;
      expect(read()).toBe(6);
      dependency.default = 4;
      dependency.value = 5;
      expect(read()).toBe(12);
      expect(read).toHaveProperty('__moduleId', 17);
    });

    test.each(['module', 'exports', 'global', 'require'])(
      'keeps Metro bindings separate from a captured %s',
      (name) => {
        const { code, modules } = runBundleModePlugin(
          `export default function make(${name}) {
            return () => {
              'worklet';
              function inner() { 'worklet'; return 1; }
              return { ${name}, nested: inner() };
            };
          }`
        );
        const make = executeModule(code);
        const read = make(42) as () => unknown;
        expect(read()).toEqual({ [name]: 42, nested: 1 });
        expect(read).toHaveProperty('__moduleId', 17);
        expect(modules[0].content).not.toContain(`Factory([${name}])`);
      }
    );

    test('loads nested virtual modules when an import is named require', () => {
      const { code, modules } = runBundleModePlugin(
        `import { value as require } from 'some-library';
        export default function outer() {
          'worklet';
          function inner() { 'worklet'; return 1; }
          return inner() + require;
        }`,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(code).toMatchSnapshot();
      expect(modules[0].content).toMatchSnapshot();
      const dependency = { value: 1 };
      const outer = executeModule(code, dependency);
      expect(outer()).toBe(2);
      dependency.value = 2;
      expect(outer()).toBe(3);
    });

    test('keeps calls to a local require inside a virtual module', () => {
      const { code } = runBundleModePlugin(
        `export default function outer() {
          'worklet';
          const require = x => x + 2;
          const read = () => { 'worklet'; return 4; };
          return require(read());
        }`
      );
      expect(executeModule(code)()).toBe(6);
    });

    test('keeps the public name of a recursive worklet named require', () => {
      const { code } = runBundleModePlugin(
        `export function require(n) { 'worklet'; return n ? require(n - 1) : 7; }`
      );
      const loaded = loadModule(code);
      expect(loaded).toHaveProperty('require');
      expect(Reflect.get(loaded, 'require')(2)).toBe(7);
    });

    test('preserves local require calls and avoids existing aliases across scopes', () => {
      const { code } = runBundleModePlugin(
        `const require = 4;
        export default function make(_require) {
          const outer = require;
          function middle(require) {
            return () => {
              'worklet';
              const inner = () => { 'worklet'; return 1; };
              return require(outer) + _require + inner();
            };
          }
          return middle(x => x * 2);
        }`
      );
      const read = executeModule(code)(3) as () => number;
      expect(read()).toBe(12);
    });

    test.each(['module', 'exports', 'global', 'require'])(
      'keeps the public name of an exported %s binding',
      (name) => {
        const { code } = runBundleModePlugin(
          `export const ${name} = 7, other = 3;
          export default function read() { 'worklet'; return ${name} + other; }`
        );
        const loaded = loadModule(code);
        expect(loaded.default()).toBe(10);
        expect(loaded).toMatchObject({ [name]: 7, other: 3 });
      }
    );

    test('separates a captured module.id from the Metro module.id', () => {
      const { modules } = runBundleModePlugin(
        "function make(module) { return () => { 'worklet'; return module.id; }; }"
      );
      expect(modules[0].content).toMatchSnapshot();
      const read = executeModule(modules[0].content)([
        { id: 99 },
      ]) as () => number;
      expect(read()).toBe(99);
      expect(read).toHaveProperty('__moduleId', 17);
    });

    test('preserves local bindings and keys when renaming a captured module', () => {
      const { modules } = runBundleModePlugin(
        `function make(module) {
          return (_module) => {
            'worklet';
            const shadow = (module) => module;
            return { module, local: shadow(3), argument: _module };
          };
        }`
      );
      const captured = { id: 99 };
      const read = executeModule(modules[0].content)([captured]) as (
        argument: number
      ) => unknown;
      expect(read(4)).toEqual({ module: captured, local: 3, argument: 4 });
      expect(read).toHaveProperty('__closure', [captured]);
      expect(read).toHaveProperty('__moduleId', 17);
    });

    test('reads the Metro ID for a recursive worklet named module with captures', () => {
      const { modules } = runBundleModePlugin(
        `function make(value) {
          function module(n) {
            'worklet';
            return n ? module(n - 1) : value;
          }
          return module;
        }`
      );
      expect(modules[0].content).toMatchSnapshot();
      const recurse = executeModule(modules[0].content)([7]) as (
        n: number
      ) => number;
      expect(recurse(2)).toBe(7);
      expect(recurse).toHaveProperty('__moduleId', 17);
    });
  });

  describe('source replacement', () => {
    test.each(['arrow', 'method'])(
      'does not shadow forwarded imports with the closure-free %s worklet binding',
      (kind) => {
        const name = kind === 'arrow' ? 'testJs1' : 'read';
        const body = `{ 'worklet'; return [${name}(), _${name}()]; }`;
        const expression =
          kind === 'arrow' ? `() => ${body}` : `{ read() ${body} }.read`;
        const { modules } = runBundleModePlugin(
          `
          import { first as ${name}, second as _${name} } from 'some-library';
          const f = ${expression};
        `,
          {},
          { importForwarding: { moduleNames: ['some-library'] } }
        );
        expect(modules[0].content).toContain(`const __${name} =`);
        expect(modules[0].content).toMatchSnapshot();
      }
    );

    test('packs captures in the same order at the call site and in the factory', () => {
      const { code, modules } = runBundleModePlugin(`
        function make(z, missing, a) {
          return (suffix) => {
            'worklet';
            return [z.value, missing, a, suffix];
          };
        }
        module.exports = make;
      `);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
      expect(modules[0].content).toMatchSnapshot();
    });

    test('exports closure-free worklets without a factory call', () => {
      const { code, modules } = runBundleModePlugin(`
        function factorial(n) {
          'worklet';
          return n <= 1 ? 1 : n * factorial(n - 1);
        }
        module.exports = factorial;
      `);
      expect(code).toMatch(/\.default;/);
      expect(modules[0].content).not.toContain('Factory');
      expect(modules[0].content).not.toContain('__closure');
    });

    test('replaces inline factory with a require of the generated module', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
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
      const { modules } = runBundleModePlugin(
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
      expect(modules).toHaveLength(1);
      expect(modules[0].content.includes(source)).toBe(forwarded);
    });

    test('does not forward a namespace import of a listed module', () => {
      const { modules } = runBundleModePlugin(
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
      expect(modules).toHaveLength(1);
      expect(modules[0].content.includes('some-library')).toBe(false);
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
      const { modules } = runBundleModePlugin(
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
      expect(modules).toHaveLength(1);
      expect(modules[0].content.includes('helperModule')).toBe(forwarded);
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

  describe('worklet module generation', () => {
    test('generates one worklet module per worklet', () => {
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

      const { modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(2);
    });

    test('requires the generated module by its inline specifier', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(code).toContain(`require("${modules[0].specifier}").default`);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
    });

    test('starts the generated module with the worklet-module directive', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toMatch(WORKLET_MODULE_DIRECTIVE);
    });

    test('records the bundler module id on the worklet', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toContain('foo.__moduleId = module.id;');
    });

    test('renames a closure-free worklet named module away from the module wrapper binding', () => {
      const input = html`<script>
        function module() {
          'worklet';
          return 1;
        }
      </script>`;

      const { modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0].content).not.toMatch(/const module\b/);
      expect(modules[0].content).toContain('const _module = function');
      expect(modules[0].content).toContain('_module.__moduleId = module.id;');
      expect(modules[0].content).toContain('export default _module;');
    });

    test('closure-free generated module exports the worklet directly', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toMatchSnapshot();
    });

    test('does not emit init data', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runBundleModePlugin(input);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
      expect(modules[0].content).toMatchSnapshot();
    });

    test('does not emit stack-trace machinery', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0].content).not.toContain('__stackDetails');
      expect(modules[0].content).toMatchSnapshot();
    });

    test('generates a worklet module when cwd has no @babel/preset-typescript reachable', () => {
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
        const { modules } = runBundleModePlugin(input);
        expect(modules).toHaveLength(1);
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

      const { code, modules } = runBundleModePlugin(input);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
      expect(modules[0].content).toMatchSnapshot();
    });

    test('preserves workletizable library imports in the generated module', () => {
      const input = html`<script>
        import { foo } from 'some-library';
        function bar() {
          'worklet';
          return foo();
        }
      </script>`;

      const { code, modules } = runBundleModePlugin(
        input,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(modules).toHaveLength(1);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
      expect(modules[0].content).toMatchSnapshot();
    });

    test('strips JSX dev attributes in generated modules', () => {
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

      const { modules } = runBundleModePlugin(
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
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toContain('return <ImportedComponent />;');
      expect(modules[0].content).not.toContain('__self');
      expect(modules[0].content).not.toContain('__source');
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
      expect(redactGeneratedModules(code)).toMatchSnapshot();
    });

    test('keeps relative imports as written, since the module resolves from the importer', () => {
      const input = html`<script>
        import { foo } from './bar';
        function baz() {
          'worklet';
          return foo();
        }
      </script>`;

      const { modules } = runBundleModePlugin(
        input,
        {},
        { importForwarding: { relativePaths: ['some-library'] } },
        '/some-library/src/file.ts'
      );
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toContain(`from "./bar"`);
    });

    test('keeps relative requires inside the worklet body as written', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          const helper = require('./helper');
          return helper.foo();
        }
      </script>`;

      const { modules } = runBundleModePlugin(
        input,
        {},
        { importForwarding: { relativePaths: ['some-library'] } },
        '/some-library/file.js'
      );
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toMatch(/require\(["']\.\/helper["']\)/);
      expect(modules[0].content).toMatchSnapshot();
    });

    test('keeps relative dynamic imports inside the worklet body as written', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          return import('./helper');
        }
      </script>`;

      const { modules } = runBundleModePlugin(
        input,
        {},
        {},
        '/some-library/file.js'
      );
      expect(modules).toHaveLength(1);
      expect(modules[0].content).toMatch(/import\(["']\.\/helper["']\)/);
      expect(modules[0].content).toMatchSnapshot();
    });
  });

  describe('nested worklets', () => {
    test('extracts each nested worklet into its own module', () => {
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

      const { code, modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(2);
      const sourceRequires = countOccurrences(code, REQUIRE_PREFIX);
      expect(sourceRequires).toBe(1);
      const [outerModule, innerModule] = modules;
      expect(code).toContain(outerModule.specifier);
      expect(outerModule.content).toContain(innerModule.specifier);
      expect(redactGeneratedModules(code)).toMatchSnapshot();
      expect(redactGeneratedModules(outerModule.content)).toMatchSnapshot();
    });
  });

  describe('bail-out on already-generated worklet modules', () => {
    test('does not re-process a module with the worklet-module directive', () => {
      const input = html`<script>
        'worklet-module';
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runBundleModePlugin(input);
      expect(modules).toHaveLength(0);
      expect(code).not.toContain(REQUIRE_PREFIX);
    });

    test('autoworkletization fires before generating a module', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          scheduleOnUI(() => {
            return 1;
          });
        }
      </script>`;

      const { modules: firstPass } = runBundleModePlugin(input);
      assert(firstPass.length >= 1);
      const outerModule = firstPass[0];

      const { code: rePassedCode } = runBundleModePlugin(outerModule.content);

      expect(rePassedCode).toContain(REQUIRE_PREFIX);
    });
  });
});
