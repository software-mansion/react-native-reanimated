import '../src/jestMatchers';

import type { BabelFile, TransformOptions } from '@babel/core';
import { transformSync } from '@babel/core';
import type { EncodedSourceMap } from '@jridgewell/trace-mapping';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { strict as assert } from 'assert';
import { html } from 'code-tag';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runInNewContext } from 'vm';

import type { PluginOptions } from '../index';
import plugin from '../index';
import {
  countOccurrences,
  decodeWorkletModules,
} from '../jest/pluginTestUtils';

const MOCK_LOCATION = 'test.js';
const MOCK_TSX_LOCATION = 'test.tsx';
const MOCK_WORKLET_RUNTIME_ENTRY = 'react-native-worklets/src/index.ts';
const MOCK_OTHER_FILE = 'someOtherFile.ts';

const TOGGLE_PATH_CASES: ReadonlyArray<[label: string, filename: string]> = [
  ['source entry-point', MOCK_WORKLET_RUNTIME_ENTRY],
  ['source mode-check', 'react-native-worklets/src/debug/bundleMode.native.ts'],
  ['built entry-point', 'react-native-worklets/lib/module/index.js'],
  [
    'built mode-check',
    'react-native-worklets/lib/module/debug/bundleMode.native.js',
  ],
  [
    'prepareBundleMode polyfill',
    'react-native-worklets/bundleMode/polyfills/prepareBundleMode.js',
  ],
];

const REQUIRE_PREFIX = 'require("metro:inline;base64,';

function runPlugin(
  input: string,
  transformOpts: TransformOptions = {},
  pluginOpts: PluginOptions = {},
  filename: string = MOCK_LOCATION
) {
  const strippedInput = input.replace(/<\/?script[^>]*>/g, '');
  const config = {
    filename,
    compact: false,
    babelrc: false,
    configFile: false,
    ...transformOpts,
    plugins: [
      ...(transformOpts.plugins || []),
      [plugin, { disableSourceMaps: true, ...pluginOpts, bundleMode: true }],
    ],
  };
  const transformed = transformSync(strippedInput, config);
  assert(transformed);
  const code = transformed.code ?? '';
  return { code, modules: decodeWorkletModules(code) };
}

function transformWorkletFile(
  content: string,
  transformOpts: TransformOptions = {},
  copies = 1
) {
  const transformed = transformSync(content, {
    filename: 'test.inline-0123456789abcdef.js',
    babelrc: false,
    configFile: false,
    sourceMaps: true,
    ...transformOpts,
    plugins: Array.from({ length: copies }, (_, index) => [
      plugin,
      { bundleMode: true },
      `copy-${index}`,
    ]),
  });
  assert(transformed?.code && transformed.map);
  return { code: transformed.code, map: transformed.map };
}

function positionIn(code: string, needle: string) {
  const lines = code.split('\n');
  const line = lines.findIndex((text) => text.includes(needle));
  return { line: line + 1, column: lines[line].indexOf(needle) };
}

function originalPositionOf(
  output: ReturnType<typeof transformWorkletFile>,
  needle: string
) {
  const { line, column } = positionIn(output.code, needle);
  const original = originalPositionFor(
    new TraceMap(output.map as EncodedSourceMap),
    { line, column }
  );
  return {
    source: original.source,
    line: original.line,
    column: original.column,
  };
}

describe('babel plugin in bundleMode', () => {
  beforeEach(() => {
    process.env.WORKLETS_JEST_SHOULD_MOCK_VERSION = '1';
  });

  describe('Metro virtual modules', () => {
    test.each([
      { input: "function f() { 'worklet'; return 1; }" },
      {
        input: "const value = 2; function f() { 'worklet'; return value; }",
        closure: [2],
      },
    ])(
      'uses the Metro ID as the only hash for $input',
      ({ input, closure }) => {
        const { code, modules } = runPlugin(input);
        expect(modules).toHaveLength(1);
        expect(code).not.toContain('.worklets/');
        const content = modules[0];
        expect(content).toContain('worklet-module');
        expect(content).toMatch(/\.__workletHash\s*=\s*module\.id/);
        expect(content).not.toContain('.__moduleId');
        expect(content.match(/\.__workletHash\s*=/g)).toHaveLength(1);
        const exported = executeModule(content);
        const worklet = closure ? exported(closure) : exported;
        expect(worklet).toHaveProperty('__workletHash', 17);
        expect(runPlugin(content).code).not.toContain('metro:inline');
      }
    );

    test('keeps relative imports and requires relative to the original file', () => {
      const { modules } = runPlugin(
        "import { x } from './a'; function f() { 'worklet'; return x + require('./b'); }",
        {},
        {},
        'react-native-worklets/src/test.ts'
      );
      const content = modules[0];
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
        if (!request.startsWith('metro:inline;base64,')) {
          return dependency;
        }
        const [nested] = decodeWorkletModules(request);
        return loadModule(nested, dependency);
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
        const { modules } = runPlugin(
          `function ${name}(n) { 'worklet'; return n ? ${name}(n - 1) : ${name}; }`
        );
        const worklet = executeModule(modules[0]);
        expect(worklet(1)).toBe(worklet);
      }
    );

    test.each(['some-library', './local'])(
      'forwards reserved import aliases from %s',
      (source) => {
        const { modules } = runPlugin(
          `import { helper as module } from '${source}'; function f() { 'worklet'; return module(); }`,
          {},
          { importForwarding: { moduleNames: ['some-library'] } },
          'react-native-worklets/src/test.ts'
        );
        expect(modules[0]).toContain(source);
        const worklet = executeModule(modules[0]);
        expect(worklet()).toBe(42);
        expect(worklet).toHaveProperty('__workletHash', 17);
      }
    );

    test.each(['module', 'exports', 'global', 'require'])(
      'keeps the import named %s live without renaming local bindings',
      (name) => {
        const { modules } = runPlugin(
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
        const read = executeModule(modules[0], dependency);
        expect(read(4)).toEqual([1, 3, 4]);
        dependency.value = 2;
        expect(read(4)).toEqual([2, 3, 4]);
        expect(read).toHaveProperty('__workletHash', 17);
      }
    );

    test('preserves the shorthand key and shadowed parameter when renaming an import', () => {
      const { modules } = runPlugin(
        `import { value as global } from 'some-library';
        function read() {
          'worklet';
          const shadow = (global) => global;
          return { global, local: shadow(3) };
        }`,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(modules[0]).toMatchSnapshot();
    });

    test('keeps default and named imports live in a worklet with captures', () => {
      const { modules } = runPlugin(
        `import module, { value as exports } from './values';
        function make(offset) {
          return () => { 'worklet'; return module + exports + offset; };
        }`,
        {},
        {},
        'react-native-worklets/src/test.ts'
      );
      expect(modules[0]).toMatchSnapshot();
      const dependency = { __esModule: true, default: 1, value: 2 };
      const read = executeModule(modules[0], dependency)([3]) as () => number;
      expect(read()).toBe(6);
      dependency.default = 4;
      dependency.value = 5;
      expect(read()).toBe(12);
      expect(read).toHaveProperty('__workletHash', 17);
    });

    test.each(['module', 'exports', 'global', 'require'])(
      'keeps Metro bindings separate from a captured %s',
      (name) => {
        const { code, modules } = runPlugin(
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
        expect(read).toHaveProperty('__workletHash', 17);
        expect(modules[0]).not.toContain(`Factory([${name}])`);
      }
    );

    const defaultParameters = [
      ['an identifier', 'x = NAME', 'x'],
      ['a destructuring pattern', '{ x = NAME } = {}', 'x'],
      ['an array pattern in a rest element', '...[x = NAME]', 'x'],
      ['an object shorthand', 'x = { NAME }', 'x.NAME'],
      ['a nested function', 'x = () => NAME', 'x()'],
      [
        'a nested function with its own default',
        'x = (y = NAME) => { var NAME = 3; return y; }',
        'x()',
      ],
    ].flatMap(([description, parameter, result]) =>
      ['module', 'exports', 'global', 'require'].map((name) => ({
        description,
        name,
        parameter: parameter.replaceAll('NAME', name),
        result: result.replaceAll('NAME', name),
      }))
    );

    test.each(defaultParameters)(
      'keeps a module-level $name in the default parameter of a function that redeclares it, in $description',
      ({ name, parameter, result }) => {
        const { code, modules } = runPlugin(
          `var ${name} = 7;
          function read(${parameter}) { let ${name} = 2; return ${result}; }
          const worklet = () => { 'worklet'; return 1; };
          const load = () => read();
          export { load as default };`
        );
        expect([code, ...modules]).toMatchSnapshot();
        expect(executeModule(code)()).toBe(7);
      }
    );

    test.each(defaultParameters)(
      'keeps a captured $name in the default parameter of a function that redeclares it, in $description',
      ({ name, parameter, result }) => {
        const { code, modules } = runPlugin(
          `export default function make(${name}) {
            return () => {
              'worklet';
              function read(${parameter}) { let ${name} = 2; return ${result}; }
              return [${name}, read()];
            };
          }`
        );
        expect([code, ...modules]).toMatchSnapshot();
        const read = executeModule(code)(7) as () => unknown;
        expect(read()).toEqual([7, 7]);
        expect(read).toHaveProperty('__workletHash', 17);
      }
    );

    test.each([
      ['an array pattern', '[module, module] = [1, 7];'],
      ['an object pattern', '({ a: module, b: module } = { a: 1, b: 7 });'],
      ['a for...of loop', 'for ([module, module] of [[1, 7]]);'],
      ['a for...in loop', 'for ([module, module] in { 17: 0 });'],
      ['an update', 'module++; module--; module = 7;'],
    ])(
      'assigns twice to a module-level binding in a default parameter, in %s',
      (_description, assignment) => {
        const { code, modules } = runPlugin(
          `var module = 3;
          function read(x = (() => { ${assignment} return module; })()) {
            let module = 2;
            return Number(x);
          }
          const worklet = () => { 'worklet'; return 1; };
          const load = () => [read(), Number(module)];
          export { load as default };`
        );
        expect([code, ...modules]).toMatchSnapshot();
        expect(executeModule(code)()).toEqual([7, 7]);
      }
    );

    test.each([
      ['let in for...of', 'for (let module of [9]) seen = module;'],
      ['const in for...of', 'for (const module of [9]) seen = module;'],
      ['a pattern in for...of', 'for (let [module] of [[9]]) seen = module;'],
      ['let in for...in', 'for (let module in { 9: 0 }) seen = module;'],
      ['var in for...of', 'for (var module of [9]) seen = module;'],
      ['let in for', 'for (let module = 9; !seen; ) seen = module;'],
    ])(
      'keeps a loop variable in a default parameter apart from a module-level binding, with %s',
      (description, loop) => {
        const { code, modules } = runPlugin(
          `var module = 3;
          function read(x = (() => { let seen; ${loop} return [Number(module), Number(seen)]; })()) {
            let module = 2;
            return x;
          }
          const worklet = () => { 'worklet'; return 1; };
          const load = () => read();
          export { load as default };`
        );
        expect([code, ...modules]).toMatchSnapshot();
        const outer = description.startsWith('var') ? 9 : 3;
        expect(executeModule(code)()).toEqual([outer, 9]);
      }
    );

    test.each(['value', 'module', 'exports', 'global', 'require'])(
      'captures %s when only the default parameter of a function that redeclares it reads it',
      (name) => {
        const { code, modules } = runPlugin(
          `export default function make(${name}) {
            return () => {
              'worklet';
              function read(x = ${name}) { let ${name} = 2; return x; }
              return read();
            };
          }`
        );
        expect([code, ...modules]).toMatchSnapshot();
        const read = executeModule(code)(7) as () => unknown;
        expect(read()).toBe(7);
      }
    );

    test('captures a variable that only the default parameter of the worklet reads', () => {
      const { code, modules } = runPlugin(
        `export default function make(value) {
          return (x = value) => { 'worklet'; var value = 2; return [x, value]; };
        }`
      );
      expect([code, ...modules]).toMatchSnapshot();
      const read = executeModule(code)(7) as () => unknown;
      expect(read()).toEqual([7, 2]);
    });

    test('does not rename a default parameter that reads another parameter', () => {
      const { code, modules } = runPlugin(
        `var global = 7;
        function read(global, x = global) { return x; }
        const named = function global(x = global) { return x === named; };
        const worklet = () => { 'worklet'; return 1; };
        const load = () => [read(3), named(), global];
        export { load as default };`
      );
      expect([code, ...modules]).toMatchSnapshot();
      expect(executeModule(code)()).toEqual([3, true, 7]);
    });

    test('keeps the enclosing require in a default parameter', () => {
      const { code, modules } = runPlugin(
        `export default function outer(require) {
          function read(x = require) { let require = 2; return x; }
          const worklet = () => { 'worklet'; return 1; };
          return [read(), worklet()];
        }`
      );
      expect([code, ...modules]).toMatchSnapshot();
      expect(executeModule(code)(7)).toEqual([7, 1]);
    });

    test('loads nested virtual modules when an import is named require', () => {
      const { code, modules } = runPlugin(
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
      expect(modules[0]).toMatchSnapshot();
      const dependency = { value: 1 };
      const outer = executeModule(code, dependency);
      expect(outer()).toBe(2);
      dependency.value = 2;
      expect(outer()).toBe(3);
    });

    test('keeps calls to a local require inside a virtual module', () => {
      const { code } = runPlugin(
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
      const { code } = runPlugin(
        `export function require(n) { 'worklet'; return n ? require(n - 1) : 7; }`
      );
      const loaded = loadModule(code);
      expect(loaded).toHaveProperty('require');
      expect(Reflect.get(loaded, 'require')(2)).toBe(7);
    });

    test('preserves local require calls and avoids existing aliases across scopes', () => {
      const { code } = runPlugin(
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
        const { code } = runPlugin(
          `export const ${name} = 7, other = 3;
          export default function read() { 'worklet'; return ${name} + other; }`
        );
        const loaded = loadModule(code);
        expect(loaded.default()).toBe(10);
        expect(loaded).toMatchObject({ [name]: 7, other: 3 });
      }
    );

    test('separates a captured module.id from the Metro module.id', () => {
      const { modules } = runPlugin(
        "function make(module) { return () => { 'worklet'; return module.id; }; }"
      );
      expect(modules[0]).toMatchSnapshot();
      const read = executeModule(modules[0])([{ id: 99 }]) as () => number;
      expect(read()).toBe(99);
      expect(read).toHaveProperty('__workletHash', 17);
    });

    test('preserves local bindings and keys when renaming a captured module', () => {
      const { modules } = runPlugin(
        `function make(module) {
          return (_module) => {
            'worklet';
            const shadow = (module) => module;
            return { module, local: shadow(3), argument: _module };
          };
        }`
      );
      const captured = { id: 99 };
      const read = executeModule(modules[0])([captured]) as (
        argument: number
      ) => unknown;
      expect(read(4)).toEqual({ module: captured, local: 3, argument: 4 });
      expect(read).toHaveProperty('__closure', [captured]);
      expect(read).toHaveProperty('__workletHash', 17);
    });

    test('reads the Metro ID for a recursive worklet named module with captures', () => {
      const { modules } = runPlugin(
        `function make(value) {
          function module(n) {
            'worklet';
            return n ? module(n - 1) : value;
          }
          return module;
        }`
      );
      expect(modules[0]).toMatchSnapshot();
      const recurse = executeModule(modules[0])([7]) as (n: number) => number;
      expect(recurse(2)).toBe(7);
      expect(recurse).toHaveProperty('__workletHash', 17);
    });

    test('restores inline worklet positions in development only', () => {
      const input =
        "function f() {\n  'worklet';\n  throw new Error('test');\n}";
      const options = { disableSourceMaps: false };
      const { modules } = runPlugin(input, { envName: 'development' }, options);
      const content = modules[0];
      const output = transformWorkletFile(content, {
        envName: 'development',
      });
      expect(originalPositionOf(output, 'throw new Error')).toEqual({
        source: expect.stringContaining(MOCK_LOCATION),
        ...positionIn(input, 'throw new Error'),
      });
      const release = runPlugin(input, { envName: 'production' }, options);
      expect(release.modules[0]).not.toContain('workletSourceMap=');
    });

    test('emits virtual modules independently of the caller flag', () => {
      const { code } = runPlugin("function f() { 'worklet'; }", {
        caller: {
          name: 'metro',
          supportsInlineModules: false,
        } as TransformOptions['caller'],
      });
      expect(code).toContain(REQUIRE_PREFIX);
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
        const { modules } = runPlugin(
          `
          import { first as ${name}, second as _${name} } from 'some-library';
          const f = ${expression};
        `,
          {},
          { importForwarding: { moduleNames: ['some-library'] } }
        );
        expect(modules[0]).toContain(`const __${name} =`);
        expect(modules[0]).toMatchSnapshot();
      }
    );

    test('packs captures in the same order at the call site and in the factory', () => {
      const { code, modules } = runPlugin(`
        function make(z, missing, a) {
          return (suffix) => {
            'worklet';
            return [z.value, missing, a, suffix];
          };
        }
        module.exports = make;
      `);
      expect(code).toMatchSnapshot();
      expect(modules[0]).toMatchSnapshot();
    });

    test('exports closure-free worklets without a factory call', () => {
      const { code, modules } = runPlugin(`
        function factorial(n) {
          'worklet';
          return n <= 1 ? 1 : n * factorial(n - 1);
        }
        module.exports = factorial;
      `);
      expect(code).toMatch(/\.default;/);
      expect(modules[0]).not.toContain('Factory');
      expect(modules[0]).not.toContain('__closure');
    });

    test('replaces inline factory with a require to the worklet module', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runPlugin(input);
      expect(modules).toHaveLength(1);
      expect(code).toMatchSnapshot();
    });

    test('still captures closure even with "no-worklet-closure" directive', () => {
      const input = html`<script>
        const x = 1;
        function foo() {
          'worklet';
          'no-worklet-closure';
          return x;
        }
      </script>`;

      const { code, modules } = runPlugin(input);
      expect(modules).toHaveLength(1);
      expect(code).toMatchSnapshot();
      expect(modules[0]).toMatchSnapshot();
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
      const { modules } = runPlugin(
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
      expect(modules[0].includes(source)).toBe(forwarded);
    });

    test('does not forward a namespace import of a listed module', () => {
      const { modules } = runPlugin(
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
      expect(modules[0].includes('some-library')).toBe(false);
    });

    test('forwards imports that Babel does not mark as constant', () => {
      const markImportsAsNotConstant = {
        pre(file: BabelFile) {
          for (const binding of Object.values(file.scope.bindings)) {
            if (binding.kind === 'module') {
              binding.constant = false;
            }
          }
        },
      };
      const { modules } = runPlugin(
        `
        import { value } from 'some-library';
        function foo() {
          'worklet';
          return value;
        }
      `,
        { plugins: [() => markImportsAsNotConstant] },
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(modules).toHaveLength(1);
      expect(modules[0]).toContain('some-library');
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
      const { modules } = runPlugin(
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
      expect(modules[0].includes('helperModule')).toBe(forwarded);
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
        runPlugin(input, {}, pluginOpts);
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

  describe('worklet module emission', () => {
    test('emits one virtual module per worklet', () => {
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

      const { modules } = runPlugin(input);
      expect(modules).toHaveLength(2);
    });

    test('closure-free module exports the worklet directly', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { modules } = runPlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatchSnapshot();
    });

    test('virtual module carries a source map to the original lines', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { modules } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(modules).toHaveLength(1);
      const encoded = modules[0].match(/^\/\/# workletSourceMap=(\S+)$/m)?.[1];
      assert(encoded);
      const map = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
      expect(map.sources).toEqual([expect.stringContaining(MOCK_LOCATION)]);
      expect(
        originalPositionOf(transformWorkletFile(modules[0]), 'return x').line
      ).toBe(positionIn(input, 'return x').line);
    });

    test('restores worklet module locations once when the plugin runs twice', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { modules } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(modules).toHaveLength(1);

      expect(transformWorkletFile(modules[0], {}, 2).map).toEqual(
        transformWorkletFile(modules[0]).map
      );
    });

    test('maps module statements to their original lines', () => {
      const input = html`<script>
          function foo(width) {
            'worklet';
            const doubled = width * 2;
            throw new Error(doubled);
          }
        </script>`;

      const { modules } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(modules).toHaveLength(1);
      for (const statement of ['const doubled', 'throw new Error']) {
        expect(
          originalPositionOf(transformWorkletFile(modules[0]), statement)
        ).toEqual({
          source: expect.stringContaining(MOCK_LOCATION),
          ...positionIn(input, statement),
        });
      }
    });

    test('keeps the generated locations of worklet modules in release builds', () => {
      const input = html`<script>
        function foo(width) {
          'worklet';
          throw new Error(width);
        }
      </script>`;

      const { modules } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(modules).toHaveLength(1);

      expect(
        originalPositionOf(
          transformWorkletFile(modules[0], { envName: 'production' }),
          'throw new Error'
        )
      ).toEqual({
        source: expect.stringContaining('test.inline-0123456789abcdef.js'),
        ...positionIn(modules[0], 'throw new Error'),
      });
    });

    test('does not emit init data', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runPlugin(input);
      expect(code).toMatchSnapshot();
      expect(modules[0]).toMatchSnapshot();
    });

    test('does not emit stack-trace machinery', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { modules } = runPlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0]).not.toContain('__stackDetails');
      expect(modules[0]).toMatchSnapshot();
    });

    test('emits a worklet module when cwd has no @babel/preset-typescript reachable', () => {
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
        const { modules } = runPlugin(input);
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

      const { code, modules } = runPlugin(input);
      expect(code).toMatchSnapshot();
      expect(modules[0]).toMatchSnapshot();
    });

    test('preserves workletizable library imports in the virtual module', () => {
      const input = html`<script>
        import { foo } from 'some-library';
        function bar() {
          'worklet';
          return foo();
        }
      </script>`;

      const { code, modules } = runPlugin(
        input,
        {},
        { importForwarding: { moduleNames: ['some-library'] } }
      );
      expect(modules).toHaveLength(1);
      expect(code).toMatchSnapshot();
      expect(modules[0]).toMatchSnapshot();
    });

    test('strips JSX dev attributes in virtual modules', () => {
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

      const { modules } = runPlugin(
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
      expect(modules[0]).toContain('return <ImportedComponent />;');
      expect(modules[0]).not.toContain('__self');
      expect(modules[0]).not.toContain('__source');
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

      const { code } = runPlugin(
        input,
        { presets: [['@babel/preset-react', { runtime: 'classic' }]] },
        {},
        MOCK_TSX_LOCATION
      );
      expect(code).toContain('LocalComponent');
      expect(code).toMatchSnapshot();
    });

    test('preserves relative imports', () => {
      const input = html`<script>
        import { foo } from './bar';
        function baz() {
          'worklet';
          return foo();
        }
      </script>`;

      const fakeFilename = '/some-library/src/file.ts';
      const { modules } = runPlugin(
        input,
        {},
        { importForwarding: { relativePaths: ['some-library'] } },
        fakeFilename
      );
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/from ['"]\.\/bar['"]/);
    });

    test('preserves relative requires inside the worklet body', () => {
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
      const { modules } = runPlugin(
        input,
        {},
        { importForwarding: { relativePaths: ['some-library'] } },
        fakeFilename
      );
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).toMatchSnapshot();
    });

    test('preserves relative dynamic imports inside the worklet body', () => {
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
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/import\(['"]\.\/helper['"]\)/);
      expect(modules[0]).toMatchSnapshot();
    });

    test('preserves relative requires from files without import forwarding', () => {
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
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).toMatchSnapshot();
    });

    test('preserves arguments to Metro and locally defined require calls', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          const nested = (x = require('./helper')) => {
            const require = (y) => y;
            return [x, require('./local')];
          };
          return nested();
        }
      </script>`;

      const { modules } = runPlugin(input);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).toMatch(/require\(['"]\.\/local['"]\)/);
    });
  });

  describe('bundle mode flag toggle', () => {
    for (const [label, filename] of TOGGLE_PATH_CASES) {
      test(`flips _WORKLETS_BUNDLE_MODE_ENABLED to true in the ${label} file`, () => {
        const input = html`<script>
          globalThis._WORKLETS_BUNDLE_MODE_ENABLED = false;
        </script>`;

        const { code } = runPlugin(input, {}, {}, filename);
        expect(code).toContain(
          'globalThis._WORKLETS_BUNDLE_MODE_ENABLED = true;'
        );
      });
    }

    test('does not flip the flag in unrelated files', () => {
      const input = html`<script>
        globalThis._WORKLETS_BUNDLE_MODE_ENABLED = false;
      </script>`;

      const { code } = runPlugin(input, {}, {}, MOCK_OTHER_FILE);
      expect(code).toMatchSnapshot();
    });
  });

  describe('strictGlobal default', () => {
    const input = html`<script>
      function f() {
        'worklet';
        globalStuff();
      }
    </script>`;

    test.each([
      { name: 'unset', options: {} },
      { name: 'undefined', options: { strictGlobal: undefined } },
      { name: 'true', options: { strictGlobal: true } },
    ])(
      'does not capture unbound identifiers when it is $name',
      ({ options }) => {
        const { code, modules } = runPlugin(input, {}, options);
        expect(modules).toHaveLength(1);
        expect(modules[0]).toContain('globalStuff()');
        expect(code).not.toContain('globalStuff');
      }
    );

    test('captures unbound identifiers when it is false (babel-only)', () => {
      const { code, modules } = runPlugin(input, {}, { strictGlobal: false });
      expect(modules).toHaveLength(1);
      expect(code).toContain('globalStuff');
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

      const { code, modules } = runPlugin(input);
      expect(modules).toHaveLength(2);
      const sourceRequires = countOccurrences(code, REQUIRE_PREFIX);
      expect(sourceRequires).toBe(1);
      expect(code).toMatchSnapshot();
      expect(modules[0]).toMatchSnapshot();
      expect(modules[1]).toContain('return 1');
    });
  });

  describe('with source maps enabled', () => {
    test('emits a worklet module without crashing', () => {
      // Other tests in this file disable source maps so the filename can be
      // arbitrary; here we run with real source-map generation against a real
      // file path so that path is at least exercised once.
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, modules } = runPlugin(
        input,
        {},
        { disableSourceMaps: false },
        __filename
      );
      expect(modules).toHaveLength(1);
      expect(code).toContain(REQUIRE_PREFIX);
    });
  });

  describe('bail-out on already-generated worklet modules', () => {
    test('autoworkletization fires before emitting a module', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          scheduleOnUI(() => {
            return 1;
          });
        }
      </script>`;

      const { modules: firstPass } = runPlugin(input);
      assert(firstPass.length >= 1);
      const outerFile = firstPass[0];

      const { code: rePassedCode } = runPlugin(outerFile);

      expect(rePassedCode).toContain(REQUIRE_PREFIX);
    });
  });
});
