import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const INDEXING_PATCH = path.resolve(
  import.meta.dirname,
  '../packages/react-native-worklets/bundleMode/patches/yarn/metro/metro-npm-0.88.0-4800af9fce.patch'
);

export function prepareBundleCost(root: string) {
  const appRequire = createRequire(
    path.join(root, 'apps/fabric-example/package.json')
  );
  const pluginPath = appRequire.resolve('react-native-worklets/plugin');
  const plugin = fs.readFileSync(pluginPath, 'utf8');
  if (plugin.includes('metro:inline')) {
    return;
  }
  if (!/["']\.worklets["']/.test(plugin)) {
    throw new Error(`Unknown Bundle Mode output in ${pluginPath}`);
  }

  const updated = patchRelativeImports(addOrigins(plugin));
  const metro = path.dirname(appRequire.resolve('metro/package.json'));
  execFileSync(
    'git',
    ['apply', `--directory=${path.relative(root, metro)}`, INDEXING_PATCH],
    { cwd: root }
  );
  if (plugin !== updated) {
    fs.writeFileSync(pluginPath, updated);
  }
}

function addOrigins(plugin: string) {
  if (plugin.includes('__workletOrigin')) {
    return plugin;
  }
  return replaceOnce(
    plugin,
    '(0, fs_1.writeFileSync)(dedicatedFilePath, transformedProg);',
    '(0, fs_1.writeFileSync)(dedicatedFilePath, process.env.WORKLETS_WRITE_ORIGIN ' +
      '? `// __workletOrigin: ${state.file.opts.filename ?? "unknown"}\\n${transformedProg}` ' +
      ': transformedProg);'
  );
}

function patchRelativeImports(plugin: string) {
  const callee =
    'if ((nodePath.get("callee").isIdentifier({ name: "require" }) || nodePath.get("callee").isImport()) && (';
  if (plugin.includes('callee.isImport()') || plugin.includes(callee)) {
    return plugin;
  }
  return replaceOnce(
    replaceOnce(
      plugin,
      'if (nodePath.get("callee").isIdentifier({ name: "require" }) && (',
      callee
    ),
    'if (requiredModule.node.value.startsWith(".") && canForwardRelativeImport(state.file.opts.filename || "", state.importForwarding.relativePaths)) {',
    'if (requiredModule.node.value.startsWith(".")) {'
  );
}

function replaceOnce(source: string, target: string, replacement: string) {
  const occurrences = source.split(target).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `Expected one occurrence of ${target} in the released Worklets plugin, found ${occurrences}`
    );
  }
  return source.replace(target, replacement);
}

if (import.meta.filename === process.argv[1]) {
  prepareBundleCost(path.resolve(import.meta.dirname, '..'));
}
