import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
const require_ = createRequire(import.meta.url);
const { TraceMap, originalPositionFor } = require_('@jridgewell/trace-mapping');

let babelCore!: typeof import('@babel/core');
try {
  babelCore = require_('@babel/core');
} catch {
  // NOOP
}

test(
  'babel shim runs the Oxc transform when used as a babel plugin',
  { skip: !babelCore },
  () => {
    try {
      delete require_.cache[require_.resolve('../babel.js')];
      const shim = require_('../babel.js');
      const result = babelCore.transformSync(
        `function foo(x) { 'worklet'; return x + 1; }`,
        {
          filename: 'test.js',
          caller: { name: 'test', supportsInlineModules: true },
          babelrc: false,
          configFile: false,
          plugins: [shim],
        }
      );
      assert.ok(result && result.code);
      assert.match(
        result.code,
        /require\(["']metro:inline;base64,[A-Za-z0-9+/=]+["']\)\.default/,
        `got:\n${result?.code}`
      );

      const inPlaceResult = babelCore.transformSync(
        `function foo(x) { 'worklet'; return x + 1; }`,
        {
          filename: 'test.js',
          babelrc: false,
          configFile: false,
          plugins: [shim],
        }
      );
      assert.ok(inPlaceResult && inPlaceResult.code);
      assert.match(
        inPlaceResult.code,
        /const foo = function foo_\w+Factory\(\) \{/,
        `got:\n${inPlaceResult?.code}`
      );
      assert.doesNotMatch(inPlaceResult.code, /require\(/);

      const metroResult = babelCore.transformSync(
        `function foo(x) { 'worklet'; return x + 1; }`,
        {
          filename: 'test.js',
          babelrc: false,
          configFile: false,
          caller: { name: 'metro', bundler: 'metro' },
          plugins: [shim],
        }
      );
      assert.ok(metroResult && metroResult.code);
      assert.match(
        metroResult.code,
        /const foo = function foo_\w+Factory\(\) \{/,
        `got:\n${metroResult?.code}`
      );
      assert.doesNotMatch(metroResult.code, /require\(/);
    } finally {
      delete require_.cache[require_.resolve('../babel.js')];
    }
  }
);

test(
  'babel shim keeps the original positions in the source map',
  { skip: !babelCore },
  () => {
    const shim = require_('../babel.js');
    const result = babelCore.transformSync(
      `const foo =\n  (x) => { 'worklet'; return x + 1; };\n  foo(1);`,
      {
        filename: 'test.js',
        caller: { name: 'test', supportsInlineModules: true },
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        plugins: [shim],
      }
    );
    assert.ok(result && result.code);
    const map = new TraceMap(result.map);
    const lines = result.code.split('\n');
    const originalPositionOf = (text: string) => {
      const index = lines.findIndex((line) => line.includes(text));
      const column = lines[index].indexOf(text);
      return originalPositionFor(map, { line: index + 1, column });
    };
    assert.equal(originalPositionOf('require(').line, 2);
    const call = originalPositionOf('foo(1)');
    assert.deepEqual([call.line, call.column], [3, 2]);
  }
);
