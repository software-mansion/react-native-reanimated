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

    const fabricComponentsDependency =
      /^\s*s\.dependency ['"]React-FabricComponents['"](?:\s+#.*)?\s*$/m;

    assert.match(podspec, fabricComponentsDependency);
    assert.match(
      "s.dependency 'React-FabricComponents' # required by ReanimatedModuleProxy",
      fabricComponentsDependency
    );
    assert.doesNotMatch(
      "# s.dependency 'React-FabricComponents'",
      fabricComponentsDependency
    );

    // The old substring check accepted this commented-out declaration.
    const oldDependencyCheck = /s\.dependency ['"]React-FabricComponents['"]/;
    assert.match("# s.dependency 'React-FabricComponents'", oldDependencyCheck);
    assert.notEqual(
      fabricComponentsDependency.test("# s.dependency 'React-FabricComponents'"),
      oldDependencyCheck.test("# s.dependency 'React-FabricComponents'")
    );
  });
});
