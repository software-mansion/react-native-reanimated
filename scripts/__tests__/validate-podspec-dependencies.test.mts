import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const podspecPath = new URL(
  '../../packages/react-native-reanimated/RNReanimated.podspec',
  import.meta.url
);

describe('RNReanimated podspec', () => {
  it('declares the Fabric components dependency used by ReanimatedModuleProxy', async () => {
    const podspec = await readFile(podspecPath, 'utf8');

    assert.match(podspec, /s\.dependency ['"]React-FabricComponents['"]/);
  });
});
