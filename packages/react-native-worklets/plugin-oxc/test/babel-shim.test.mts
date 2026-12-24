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
    const shim = require_('../babel.js');
    const result = babelCore.transformSync(
      `const foo =\n  (x) => { 'worklet'; return x + 1; };\nfoo(1);`,
      {
        filename: 'test.js',
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        plugins: [[shim, { bundleMode: true }]],
      }
    );
    assert.ok(result && result.code);
    assert.match(
      result.code,
      /require\(["']metro:inline;base64,[A-Za-z0-9+/=]+["']\)\.default/,
      `got:\n${result?.code}`
    );

    const map = new TraceMap(result.map);
    const lines = result.code.split('\n');
    const originalLineOf = (text: string) => {
      const index = lines.findIndex((line) => line.includes(text));
      const column = lines[index].indexOf(text);
      return originalPositionFor(map, { line: index + 1, column }).line;
    };
    assert.equal(originalLineOf('require('), 2);
    assert.equal(originalLineOf('foo(1)'), 3);
  }
);
