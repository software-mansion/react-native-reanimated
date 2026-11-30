import type { TransformOptions } from '@babel/core';
import { transformSync } from '@babel/core';
import { beforeEach, describe, expect, test } from '@jest/globals';
import { strict as assert } from 'assert';
import { html } from 'code-tag';
import * as fs from 'fs';
import * as path from 'path';

import type { PluginOptions } from '../index';
import plugin from '../index';

const MOCK_LOCATION = 'test.js';
const WORKLETS_DIR = path.join(
  path.dirname(require.resolve('react-native-worklets/package.json')),
  '.worklets'
);
const FILE_REQUIRE_PATTERN =
  /require\("react-native-worklets\/\.worklets\/(\d+)\.js"\)\.default/g;

function runPlugin(
  input: string,
  transformOpts: TransformOptions = {},
  pluginOpts: PluginOptions = {}
): string {
  const strippedInput = input.replace(/<\/?script[^>]*>/g, '');
  const transformed = transformSync(strippedInput, {
    filename: MOCK_LOCATION,
    compact: false,
    babelrc: false,
    configFile: false,
    ...transformOpts,
    plugins: [...(transformOpts.plugins ?? []), [plugin, pluginOpts]],
  });
  assert(transformed);
  return transformed.code ?? '';
}

describe('babel plugin without a Metro caller', () => {
  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
  });

  test('emits the worklet factory in place without a caller', () => {
    const code = runPlugin(html`<script>
      function foo(x) {
        'worklet';
        return x + 2;
      }
    </script>`);
    expect(code).not.toContain('require(');
    expect(code).not.toContain('.worklets');
    expect(code).not.toContain('metro:inline');
    expect(code).toMatch(/const foo = function foo_\w+Factory\(\) \{/);
    expect(code).toContain('__workletHash');
    expect(code).toMatchSnapshot();
  });

  test('emits the worklet factory in place for a bundler that is not Metro', () => {
    const code = runPlugin(
      html`<script>
        const scale = 2;
        function foo(x) {
          'worklet';
          return x * scale;
        }
      </script>`,
      { caller: { name: 'babel-loader' } }
    );
    expect(code).not.toContain('require(');
    expect(code).toMatch(/Factory\(\[scale\]\) \{/);
    expect(code).toMatch(/\}\(\[scale\]\);/);
    expect(code).toContain('__closure = [scale]');
  });

  test('keeps a forwardable import as a plain reference in place', () => {
    const code = runPlugin(html`<script>
      import { helper } from 'react-native-worklets';
      function foo() {
        'worklet';
        return helper();
      }
    </script>`);
    expect(code).not.toContain('require(');
    expect(code).not.toContain('__closure');
    expect(code).toMatch(
      /import \{ helper \} from ["']react-native-worklets["'];/
    );
    expect(code).toContain('return helper()');
  });

  test('renames the in-place factory when a forwarded import takes its name', () => {
    const input = html`<script>
      import { helper as foo_testJs1Factory } from 'react-native-worklets';
      function foo() {
        'worklet';
        return foo_testJs1Factory();
      }
    </script>`;

    const code = runPlugin(input);
    expect(code).not.toContain('require(');
    expect(code).toContain('function _foo_testJs1Factory(');
    expect(code).toContain('return foo_testJs1Factory()');
  });

  test('writes worklet files for a Metro caller without inline module support', () => {
    const code = runPlugin(
      html`<script>
        function foo(x) {
          'worklet';
          return x + 2;
        }
      </script>`,
      { caller: { name: 'metro', bundler: 'metro' } }
    );
    const hashes = Array.from(
      code.matchAll(FILE_REQUIRE_PATTERN),
      ([, h]) => h
    );
    expect(hashes).toHaveLength(1);
    const file = path.join(WORKLETS_DIR, `${hashes[0]}.js`);
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toMatch(
      /\/\/# workletSourceMap=\S+\s*$/
    );
    fs.rmSync(file);
  });

  test('emits inline modules when the caller supports them', () => {
    const code = runPlugin(
      html`<script>
        function foo(x) {
          'worklet';
          return x + 2;
        }
      </script>`,
      { caller: { name: 'test', supportsInlineModules: true } }
    );
    expect(code).toContain('require("metro:inline;base64,');
    expect(code).not.toContain('.worklets');
  });

  describe('worklet hash', () => {
    function workletHashes(input: string, filename = MOCK_LOCATION) {
      const code = runPlugin(input, {
        filename: path.join(__dirname, filename),
        parserOpts: filename.endsWith('.ts')
          ? { plugins: ['typescript'] }
          : undefined,
      });
      return [...code.matchAll(/__workletHash\s*=\s*(0x[\da-f]+|\d+)/gi)].map(
        (match) => Number(match[1])
      );
    }

    function workletHash(input: string, filename = MOCK_LOCATION) {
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
        const code = runPlugin(input, {
          cwd: path.join(__dirname, app),
          filename: path.join(__dirname, app, 'src', 'App.js'),
        });
        return [...code.matchAll(/__workletHash\s*=\s*(0x[\da-f]+|\d+)/gi)].map(
          (match) => Number(match[1])
        );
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
});
