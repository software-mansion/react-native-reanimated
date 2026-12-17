import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { it } from 'node:test';

const require = createRequire(import.meta.url);
const { projectRoot, resolver } = require('../../metro.config.js');

it('resolves Fast Refresh URLs for shared workspace files', () => {
  const origin = projectRoot + '/.';
  for (const [moduleName, relativePath] of [
    ['./common-app/src/App.tsx', '../common-app/src/App.tsx'],
    [
      './packages/react-native-worklets/src/runtimeKind.ts',
      '../../packages/react-native-worklets/src/runtimeKind.ts',
    ],
  ]) {
    assert.equal(
      resolve(origin, moduleName),
      path.resolve(projectRoot, relativePath)
    );
    assert.equal(
      resolve(path.join(projectRoot, 'App.tsx'), moduleName),
      moduleName
    );
  }
  assert.equal(resolve(origin, './index'), './index');
});

function resolve(originModulePath: string, moduleName: string) {
  return resolver.resolveRequest(
    {
      originModulePath,
      resolveRequest: (_context: unknown, name: string) => name,
    },
    moduleName,
    'android'
  );
}
