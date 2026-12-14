import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CALLEE_TARGET =
  'if (nodePath.get("callee").isIdentifier({ name: "require" }) && (';

const CALLEE_REPLACEMENT =
  'if ((nodePath.get("callee").isIdentifier({ name: "require" }) || nodePath.get("callee").isImport()) && (';

const GATE_TARGET =
  'if (requiredModule.node.value.startsWith(".") && canForwardRelativeImport(state.file.opts.filename || "", state.importForwarding.relativePaths)) {';

const GATE_REPLACEMENT = 'if (requiredModule.node.value.startsWith(".")) {';

const ALREADY_PATCHED = 'callee.isImport()';

main();

function main() {
  const pluginPath = resolvePluginPath();
  const original = fs.readFileSync(pluginPath, 'utf8');

  if (
    original.includes(ALREADY_PATCHED) ||
    original.includes(CALLEE_REPLACEMENT)
  ) {
    console.log(
      `${pluginPath} already rewrites relative import() and require() paths`
    );
    return;
  }

  const patched = replaceOnce(
    replaceOnce(original, CALLEE_TARGET, CALLEE_REPLACEMENT, pluginPath),
    GATE_TARGET,
    GATE_REPLACEMENT,
    pluginPath
  );

  fs.writeFileSync(pluginPath, patched);
  console.log(
    `${pluginPath} now rewrites relative import() and require() paths`
  );
}

function resolvePluginPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const appDir = path.join(
    currentDir,
    '..',
    '..',
    '..',
    'apps',
    'fabric-example'
  );
  const require = createRequire(import.meta.url);
  const packageJsonPath = require.resolve(
    'react-native-worklets/package.json',
    { paths: [appDir] }
  );
  return path.join(path.dirname(packageJsonPath), 'plugin', 'index.js');
}

function replaceOnce(
  source: string,
  target: string,
  replacement: string,
  pluginPath: string
): string {
  const occurrences = source.split(target).length - 1;
  if (occurrences !== 1) {
    throw new Error(
      `expected exactly one relative require rewrite in ${pluginPath}, found ${occurrences}; ` +
        'the Bundle Mode build would fail on dynamic import() calls in worklets'
    );
  }
  return source.replace(target, replacement);
}
