import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { gradleWrapperCommand, yarnCommand } from '../host-commands.mts';

const cmdExe = process.env.ComSpec ?? 'cmd.exe';

describe('yarnCommand', () => {
  it('starts yarn.cmd through cmd.exe with a verbatim command line on Windows', () => {
    assert.deepEqual(yarnCommand(['start', '--port', '8081'], 'win32'), {
      command: cmdExe,
      args: ['/d', '/s', '/c', '""yarn.cmd" start --port 8081"'],
      windowsVerbatimArguments: true,
    });
  });

  it('spawns yarn directly with separate args elsewhere', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      assert.deepEqual(yarnCommand(['start', '--port', '8081'], platform), {
        command: 'yarn',
        args: ['start', '--port', '8081'],
        windowsVerbatimArguments: false,
      });
    }
  });
});

describe('gradleWrapperCommand', () => {
  it('starts the quoted gradlew.bat through cmd.exe on Windows', () => {
    assert.deepEqual(
      gradleWrapperCommand(
        'C:\\my repo (x86)\\android',
        [
          'assembleDebug',
          '-PreactNativeDevServerPort=8081',
          '-PreactNativeArchitectures=arm64-v8a',
        ],
        'win32'
      ),
      {
        command: cmdExe,
        args: [
          '/d',
          '/s',
          '/c',
          '""C:\\my repo (x86)\\android\\gradlew.bat" assembleDebug -PreactNativeDevServerPort=8081 -PreactNativeArchitectures=arm64-v8a"',
        ],
        windowsVerbatimArguments: true,
      }
    );
  });

  it('refuses args with cmd.exe metacharacters on Windows', () => {
    for (const abi of [
      'arm64-v8a & calc',
      'arm64-v8a|calc',
      'x86>out',
      'x86^&calc',
      'x86"&calc',
      '%PATH%',
      '!x!',
      'a b',
      'a,b',
      'x86\r\ncalc',
    ]) {
      assert.throws(
        () =>
          gradleWrapperCommand(
            'C:\\repo\\android',
            ['assembleDebug', `-PreactNativeArchitectures=${abi}`],
            'win32'
          ),
        /Refusing to pass/,
        abi
      );
    }
  });

  it('refuses a gradlew.bat path that cmd.exe would expand', () => {
    assert.throws(
      () => gradleWrapperCommand('C:\\%USERNAME%\\android', [], 'win32'),
      /Refusing to run/
    );
  });

  it('keeps separate args elsewhere, metacharacters included', () => {
    assert.deepEqual(
      gradleWrapperCommand(
        '/repo/android',
        ['assembleDebug', '-PreactNativeArchitectures=arm64-v8a & calc'],
        'linux'
      ),
      {
        command: '/repo/android/gradlew',
        args: ['assembleDebug', '-PreactNativeArchitectures=arm64-v8a & calc'],
        windowsVerbatimArguments: false,
      }
    );
  });
});
