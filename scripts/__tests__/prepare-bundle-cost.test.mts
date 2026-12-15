import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { prepareBundleCost } from '../prepare-bundle-cost.mts';

const require = createRequire(import.meta.url);

test('leaves the virtual module plugin and Metro untouched', (t) => {
  const { root, plugin, graph } = fixture(t);
  const current = fs.readFileSync(
    require.resolve('react-native-worklets/plugin'),
    'utf8'
  );
  fs.writeFileSync(plugin, current);
  const before = fs.readFileSync(graph, 'utf8');

  prepareBundleCost(root);

  assert.equal(fs.readFileSync(plugin, 'utf8'), current);
  assert.equal(fs.readFileSync(graph, 'utf8'), before);
});

test('rejects unknown plugin output without changing Metro', (t) => {
  const { root, plugin, graph } = fixture(t);
  fs.writeFileSync(plugin, 'const name = node.workletsMethodName;');
  const before = fs.readFileSync(graph, 'utf8');

  assert.throws(() => prepareBundleCost(root), /Unknown Bundle Mode output/);
  assert.equal(fs.readFileSync(graph, 'utf8'), before);
});

test('patches Metro for file-based releases even when the plugin already records origins', (t) => {
  const { root, plugin, graph } = fixture(t);
  const released =
    'const dir = ".worklets", label = "__workletOrigin"; callee.isImport()';
  fs.writeFileSync(plugin, released);

  prepareBundleCost(root);

  assert.equal(fs.readFileSync(plugin, 'utf8'), released);
  assert.match(
    fs.readFileSync(graph, 'utf8'),
    /mixedPath\.includes\(workletsDirPath\)/
  );
});

test('retains the origin and relative import fixes for older file-based releases', (t) => {
  const { root, plugin } = fixture(t);
  fs.writeFileSync(
    plugin,
    `
    const dir = ".worklets";
    (0, fs_1.writeFileSync)(dedicatedFilePath, transformedProg);
    if (nodePath.get("callee").isIdentifier({ name: "require" }) && (true)) {
      if (requiredModule.node.value.startsWith(".") && canForwardRelativeImport(state.file.opts.filename || "", state.importForwarding.relativePaths)) {}
    }
  `
  );

  prepareBundleCost(root);

  const patched = fs.readFileSync(plugin, 'utf8');
  assert.match(patched, /__workletOrigin/);
  assert.match(patched, /isImport\(\)/);
  assert.doesNotMatch(patched, /canForwardRelativeImport/);
});

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-cost-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plugin = path.join(
    root,
    'apps/fabric-example/node_modules/react-native-worklets/plugin/index.js'
  );
  const metro = path.join(root, 'node_modules/metro');
  const graph = path.join(metro, 'src/node-haste/DependencyGraph.js');
  fs.mkdirSync(path.dirname(plugin), { recursive: true });
  fs.mkdirSync(path.dirname(graph), { recursive: true });
  fs.writeFileSync(path.join(metro, 'package.json'), '{}');
  fs.copyFileSync(
    path.join(
      path.dirname(require.resolve('metro/package.json')),
      'src/node-haste/DependencyGraph.js'
    ),
    graph
  );
  return { root, plugin, graph };
}
