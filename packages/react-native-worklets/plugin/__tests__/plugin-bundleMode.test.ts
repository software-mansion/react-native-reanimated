import '../src/jestMatchers';

import type { TransformOptions } from '@babel/core';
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
      "function f() { 'worklet'; return 1; }",
      "const value = 2; function f() { 'worklet'; return value; }",
    ])('records Metro’s ID without writing files for %s', (input) => {
      const { code, modules } = runPlugin(input);
      expect(modules).toHaveLength(1);
      expect(code).not.toContain('.worklets/');
      const content = modules[0];
      expect(content).toContain('worklet-module');
      expect(content).toContain('module.id');
      expect(content).toContain('.__moduleId');
      expect(content).toContain('.__workletHash');
      expect(runPlugin(content).code).not.toContain('metro:inline');
    });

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

    test('keeps the module ID separate from captured variables', () => {
      const { modules } = runPlugin(
        "function make(__workletModuleId) { return () => { 'worklet'; return __workletModuleId; }; }"
      );
      expect(modules[0]).toMatch(/__moduleId = ___workletModuleId/);
    });

    function executeModule(source: string) {
      const output = transformSync(source, {
        configFile: false,
        babelrc: false,
        plugins: ['@babel/plugin-transform-modules-commonjs'],
      });
      assert(output?.code);
      const exports = {} as { default: (...args: unknown[]) => unknown };
      runInNewContext(output.code, {
        module: { id: 17 },
        exports,
        __workletModuleId: 42,
        require: () => ({ helper: () => 42 }),
      });
      return exports.default;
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
        expect(worklet).toHaveProperty('__moduleId', 17);
      }
    );

    test('keeps the module ID separate from free references', () => {
      const { modules } = runPlugin(
        "function f() { 'worklet'; return __workletModuleId; }",
        {},
        { strictGlobal: true }
      );
      const worklet = executeModule(modules[0]);
      expect(worklet()).toBe(42);
      expect(worklet).toHaveProperty('__moduleId', 17);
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

    test('does not rebase calls to a locally bound require', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          const require = (x) => x;
          return require('./helper');
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../not-a-workletizable-package/src/file.ts'
      );
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).not.toContain('not-a-workletizable-package');
    });

    test('preserves both unbound and block-shadowed require paths', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          let localResult;
          {
            const require = (x) => x;
            localResult = require('./local');
          }
          return [localResult, require('./helper')];
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../not-a-workletizable-package/src/file.ts'
      );
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/local['"]\)/);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
    });

    test('does not rebase calls to an outer-scope require binding', () => {
      const input = html`<script>
        const require = (x) => x;
        function baz() {
          'worklet';
          return require('./helper');
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../not-a-workletizable-package/src/file.ts'
      );
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).not.toContain('not-a-workletizable-package');
    });

    test('preserves require in a parameter default even when the function body shadows require', () => {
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

      const fakeFilename = path.resolve(
        __dirname,
        '../../../not-a-workletizable-package/src/file.ts'
      );
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).toMatch(/require\(['"]\.\/local['"]\)/);
    });

    test('preserves require in nested parameter defaults when both function bodies shadow require', () => {
      const input = html`<script>
        function baz() {
          'worklet';
          const outer = (
            fn = (x = require('./helper')) => {
              const require = (y) => y;
              return [x, require('./inner')];
            }
          ) => {
            const require = (z) => z;
            return [fn(), require('./outer')];
          };
          return outer();
        }
      </script>`;

      const fakeFilename = path.resolve(
        __dirname,
        '../../../not-a-workletizable-package/src/file.ts'
      );
      const { modules } = runPlugin(input, {}, {}, fakeFilename);
      expect(modules).toHaveLength(1);
      expect(modules[0]).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(modules[0]).toMatch(/require\(['"]\.\/inner['"]\)/);
      expect(modules[0]).toMatch(/require\(['"]\.\/outer['"]\)/);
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
