import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

for (const name of ['react-native-reanimated', 'react-native-worklets']) {
  const directory = path.resolve(import.meta.dirname, '../../packages', name);
  const script = path.join(
    directory,
    'scripts/validate-react-native-version.js'
  );
  const compatibility = JSON.parse(
    readFileSync(path.join(directory, 'compatibility.json'), 'utf8')
  );
  const supported: string[] = (compatibility.fabric ?? compatibility).nightly[
    'react-native'
  ];

  describe(name, () => {
    it('rejects React Native versions without the required headers', () => {
      const { status, stderr } = check('0.88.2');
      assert.equal(status, 1);
      assert.match(stderr, /0\.88\.2.*not compatible/);
    });

    for (const version of supported) {
      it(`accepts React Native ${version} patch releases`, () => {
        const { status, stderr } = check(`${version}.1`);
        assert.equal(status, 0, stderr);
      });
    }

    it('accepts React Native prereleases', () => {
      const { status, stderr } = check('0.89.0-rc.3');
      assert.equal(status, 0, stderr);
    });
  });

  function check(version: string) {
    return spawnSync(process.execPath, [script, version], { encoding: 'utf8' });
  }
}
