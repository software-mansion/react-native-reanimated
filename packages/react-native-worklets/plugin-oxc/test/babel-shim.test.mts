import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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
    const fs = require_('fs');
    const originalWrite = fs.writeFileSync;
    const originalMkdir = fs.mkdirSync;
    fs.writeFileSync = () => {};
    fs.mkdirSync = () => {};
    try {
      delete require_.cache[require_.resolve('../babel.js')];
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
        /require\(["']react-native-worklets\/\.worklets\/\d+\.js["']\)\.default/,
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
    } finally {
      fs.writeFileSync = originalWrite;
      fs.mkdirSync = originalMkdir;
      delete require_.cache[require_.resolve('../babel.js')];
    }
  }
);
