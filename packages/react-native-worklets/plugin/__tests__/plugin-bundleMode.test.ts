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
import type { PluginOptions } from '../index';
// eslint-disable-next-line import/first
import plugin from '../index';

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

const REQUIRE_PREFIX = 'require("react-native-worklets/.worklets/';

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
  return { code: transformed.code ?? '', files: emittedFiles() };
}

function transformWorkletFile(
  file: CapturedFile,
  transformOpts: TransformOptions = {},
  copies = 1
) {
  const transformed = transformSync(file.content, {
    filename: file.path,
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
    capturedFiles.length = 0;
    nativelyEmittedFiles().length = 0;
  });

  describe('Metro virtual modules', () => {
    const caller = { name: 'metro', supportsInlineModules: true };

    function decodeModule(code: string) {
      const match = code.match(/metro:inline;base64,([A-Za-z0-9+/=]+)/);
      assert(match);
      return Buffer.from(match[1], 'base64').toString('utf8');
    }

    test.each([
      "function f() { 'worklet'; return 1; }",
      "const value = 2; function f() { 'worklet'; return value; }",
    ])('records Metro’s ID without writing files for %s', (input) => {
      const { code, files } = runPlugin(input, { caller });
      expect(files).toHaveLength(0);
      expect(code).not.toContain('.worklets/');
      const content = decodeModule(code);
      expect(content).toContain('worklet-module');
      expect(content).toContain('module.id');
      expect(content).toContain('.__moduleId');
      expect(content).toContain('.__workletHash');
      expect(runPlugin(content, { caller }).code).not.toContain('metro:inline');
    });

    test('keeps relative imports and requires relative to the original file', () => {
      const { code } = runPlugin(
        "import { x } from './a'; function f() { 'worklet'; return x + require('./b'); }",
        { caller },
        {},
        'react-native-worklets/src/test.ts'
      );
      const content = decodeModule(code);
      expect(content).toMatch(/from ['"]\.\/a['"]/);
      expect(content).toMatch(/require\(['"]\.\/b['"]\)/);
    });

    test('keeps the module ID separate from captured variables', () => {
      const { code } = runPlugin(
        "function make(__workletModuleId) { return () => { 'worklet'; return __workletModuleId; }; }",
        { caller }
      );
      expect(decodeModule(code)).toMatch(/__moduleId = ___workletModuleId/);
    });

    function executeModule(code: string) {
      const output = transformSync(decodeModule(code), {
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
        const { code } = runPlugin(
          `function ${name}(n) { 'worklet'; return n ? ${name}(n - 1) : ${name}; }`,
          { caller }
        );
        const worklet = executeModule(code);
        expect(worklet(1)).toBe(worklet);
      }
    );

    test.each(['some-library', './local'])(
      'forwards reserved import aliases from %s',
      (source) => {
        const { code } = runPlugin(
          `import { helper as module } from '${source}'; function f() { 'worklet'; return module(); }`,
          { caller },
          { importForwarding: { moduleNames: ['some-library'] } },
          'react-native-worklets/src/test.ts'
        );
        expect(decodeModule(code)).toContain(source);
        const worklet = executeModule(code);
        expect(worklet()).toBe(42);
        expect(worklet).toHaveProperty('__moduleId', 17);
      }
    );

    test('keeps the module ID separate from free references', () => {
      const { code } = runPlugin(
        "function f() { 'worklet'; return __workletModuleId; }",
        { caller },
        { strictGlobal: true }
      );
      const worklet = executeModule(code);
      expect(worklet()).toBe(42);
      expect(worklet).toHaveProperty('__moduleId', 17);
    });

    test('restores inline worklet positions in development only', () => {
      const input =
        "function f() {\n  'worklet';\n  throw new Error('test');\n}";
      const options = { disableSourceMaps: false };
      const { code } = runPlugin(
        input,
        { caller, envName: 'development' },
        options
      );
      const content = decodeModule(code);
      const output = transformWorkletFile(
        { content, path: 'test.inline-0123456789abcdef.js' },
        { caller, envName: 'development' }
      );
      expect(originalPositionOf(output, 'throw new Error')).toEqual({
        source: expect.stringContaining(MOCK_LOCATION),
        ...positionIn(input, 'throw new Error'),
      });
      const release = runPlugin(
        input,
        { caller, envName: 'production' },
        options
      );
      expect(decodeModule(release.code)).not.toContain('workletSourceMap=');
    });

    test('uses file modules when Metro does not advertise support', () => {
      const { files, code } = runPlugin("function f() { 'worklet'; }", {
        caller: {
          ...caller,
          supportsInlineModules: false,
        } as TransformOptions['caller'],
      });
      expect(files).toHaveLength(1);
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
        const { files } = runPlugin(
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
      const { code, files } = runPlugin(`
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
      const { code, files } = runPlugin(`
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

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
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

      const { code, files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(code).toMatchSnapshot();
      expect(files[0].content).toMatchSnapshot();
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
      const { files } = runPlugin(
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
      const { files } = runPlugin(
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
      const { files } = runPlugin(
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

      const { files } = runPlugin(input);
      expect(files).toHaveLength(2);
    });

    test('written file path matches the require path', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runPlugin(input);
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

      const { files } = runPlugin(input);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatchSnapshot();
    });

    test('written file carries a source map to the original lines', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { files } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(files).toHaveLength(1);
      const encoded = files[0].content.match(
        /^\/\/# workletSourceMap=(\S+)$/m
      )?.[1];
      assert(encoded);
      const map = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
      expect(map.sources).toEqual([expect.stringContaining(MOCK_LOCATION)]);
      const writtenByBabel = capturedFiles.length > 0;
      expect(map.mappings).toBe(
        writtenByBabel
          ? 'wBACuB;EAAA;;EAEb,IAAIA,CAAC,GAAG,CAAC;EACT,OAAOA,CAAC;AACV,CAAC;AAAAC,GAAA,CAAAC,aAAA;AAAAD,GAAA,CAAAE,eAAA;AAAA,eAAAF,GAAA'
          : 'uBACuB;;CAEb,IAAI,IAAI;CACR,OAAO;AACT'
      );
    });

    test('restores worklet file locations once when the plugin runs twice', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
          return x;
        }
      </script>`;

      const { files } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(files).toHaveLength(1);

      expect(transformWorkletFile(files[0], {}, 2).map).toEqual(
        transformWorkletFile(files[0]).map
      );
    });

    test.each([false, true])(
      'maps worklet file statements to their original lines (origin comment: %s)',
      (withOrigin) => {
        const input = html`<script>
          function foo(width) {
            'worklet';
            const doubled = width * 2;
            throw new Error(doubled);
          }
        </script>`;

        const { files } = runPlugin(input, {}, { disableSourceMaps: false });
        expect(files).toHaveLength(1);
        const content = withOrigin
          ? `// __workletOrigin: ${MOCK_LOCATION}\n${files[0].content}`
          : files[0].content;

        for (const statement of ['const doubled', 'throw new Error']) {
          expect(
            originalPositionOf(
              transformWorkletFile({ ...files[0], content }),
              statement
            )
          ).toEqual({
            source: expect.stringContaining(MOCK_LOCATION),
            ...positionIn(input, statement),
          });
        }
      }
    );

    test('keeps the generated locations of worklet files in release builds', () => {
      const input = html`<script>
        function foo(width) {
          'worklet';
          throw new Error(width);
        }
      </script>`;

      const { files } = runPlugin(input, {}, { disableSourceMaps: false });
      expect(files).toHaveLength(1);

      expect(
        originalPositionOf(
          transformWorkletFile(files[0], { envName: 'production' }),
          'throw new Error'
        )
      ).toEqual({
        source: expect.stringContaining(path.basename(files[0].path)),
        ...positionIn(files[0].content, 'throw new Error'),
      });
    });

    test('does not emit init data', () => {
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runPlugin(input);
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

      const { files } = runPlugin(input);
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
        const { files } = runPlugin(input);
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

      const { code, files } = runPlugin(input);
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

      const { code, files } = runPlugin(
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

      const { files } = runPlugin(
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

      const { code } = runPlugin(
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
      const { files } = runPlugin(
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
      const { files } = runPlugin(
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toContain(
        `require("../../not-a-workletizable-package/src/helper")`
      );
      expect(files[0].content).toMatchSnapshot();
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(files[0].content).not.toContain('not-a-workletizable-package');
    });

    test('rebases unbound require while skipping block-shadowed require', () => {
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/require\(['"]\.\/local['"]\)/);
      expect(files[0].content).toMatch(
        /require\(['"]\.\.\/\.\.\/not-a-workletizable-package\/src\/helper['"]\)/
      );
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(/require\(['"]\.\/helper['"]\)/);
      expect(files[0].content).not.toContain('not-a-workletizable-package');
    });

    test('rebases require in a parameter default even when the function body shadows require', () => {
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(
        /require\(['"]\.\.\/\.\.\/not-a-workletizable-package\/src\/helper['"]\)/
      );
      expect(files[0].content).toMatch(/require\(['"]\.\/local['"]\)/);
    });

    test('rebases require in nested parameter defaults when both function bodies shadow require', () => {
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
      const { files } = runPlugin(input, {}, {}, fakeFilename);
      expect(files).toHaveLength(1);
      expect(files[0].content).toMatch(
        /require\(['"]\.\.\/\.\.\/not-a-workletizable-package\/src\/helper['"]\)/
      );
      expect(files[0].content).toMatch(/require\(['"]\.\/inner['"]\)/);
      expect(files[0].content).toMatch(/require\(['"]\.\/outer['"]\)/);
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

      const { code, files } = runPlugin(input);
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

      const { code, files } = runPlugin(input);
      assert(files.length === 2);
      const outerFile = files.find((f) => code.includes(path.basename(f.path)));
      assert(outerFile);
      expect(files[files.length - 1]).toBe(outerFile);
    });
  });

  describe('with source maps enabled', () => {
    test('emits a worklet file without crashing', () => {
      // Other tests in this file disable source maps so the filename can be
      // arbitrary; here we run with real source-map generation against a real
      // file path so that path is at least exercised once.
      const input = html`<script>
        function foo() {
          'worklet';
          var x = 1;
        }
      </script>`;

      const { code, files } = runPlugin(
        input,
        {},
        { disableSourceMaps: false },
        __filename
      );
      expect(files).toHaveLength(1);
      expect(code).toContain(REQUIRE_PREFIX);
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

      const { code, files } = runPlugin(input, {}, {}, generatedFilename);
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

      const { files: firstPass } = runPlugin(input);
      assert(firstPass.length >= 1);
      const outerFile = firstPass[firstPass.length - 1];

      const { code: rePassedCode } = runPlugin(
        outerFile.content,
        {},
        {},
        outerFile.path
      );

      expect(rePassedCode).toContain(REQUIRE_PREFIX);
    });
  });
});
