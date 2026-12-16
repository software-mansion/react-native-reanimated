import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { gradleWrapperCommand, yarnCommand } from '../host-commands.mts';

describe('yarnCommand', () => {
  it('builds one yarn.cmd command line for a shell on Windows', () => {
    assert.deepEqual(yarnCommand(['start', '--port', '8081'], 'win32'), {
      command: 'yarn.cmd start --port 8081',
      args: [],
      shell: true,
    });
  });

  it('spawns yarn directly with separate args elsewhere', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      assert.deepEqual(yarnCommand(['start', '--port', '8081'], platform), {
        command: 'yarn',
        args: ['start', '--port', '8081'],
        shell: false,
      });
    }
  });
});

describe('gradleWrapperCommand', () => {
  it('builds one quoted gradlew.bat command line for a shell on Windows', () => {
    assert.deepEqual(
      gradleWrapperCommand(
        'C:\\my repo\\android',
        ['assembleDebug', '-PreactNativeDevServerPort=8081'],
        'win32'
      ),
      {
        command:
          '"C:\\my repo\\android\\gradlew.bat" assembleDebug -PreactNativeDevServerPort=8081',
        args: [],
        shell: true,
      }
    );
  });

  it('uses the gradlew script directly with separate args elsewhere', () => {
    assert.deepEqual(
      gradleWrapperCommand('/repo/android', ['assembleDebug'], 'linux'),
      {
        command: '/repo/android/gradlew',
        args: ['assembleDebug'],
        shell: false,
      }
    );
  });
});
