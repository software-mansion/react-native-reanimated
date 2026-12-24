import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const COMMON_CPP_DIR = path.resolve(
  import.meta.dirname,
  '../../packages/react-native-reanimated/Common/cpp'
);
const FIXTURE_DIR = path.join(
  import.meta.dirname,
  '__fixtures__',
  'layoutRequestRates'
);

describe('LayoutRequestRates', () => {
  let buildDir: string;

  before(() => {
    buildDir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-request-rates-'));
    compileProgram(buildDir);
  });

  after(() => {
    fs.rmSync(buildDir, { recursive: true, force: true });
  });

  it('refuses the native route from the fifth request in less than 250 ms', () => {
    assert.deepEqual(routesOf(buildDir, [0, 60, 120, 180, 249]), [
      'native',
      'native',
      'native',
      'native',
      'frame-driven',
    ]);
  });

  it('keeps the native route when five requests span 250 ms', () => {
    assert.deepEqual(routesOf(buildDir, [0, 60, 120, 180, 250]), [
      'native',
      'native',
      'native',
      'native',
      'native',
    ]);
  });
});

function compileProgram(buildDir: string) {
  execFileSync('c++', [
    '-std=c++20',
    '-I',
    path.join(FIXTURE_DIR, 'stubs'),
    '-I',
    COMMON_CPP_DIR,
    path.join(FIXTURE_DIR, 'main.cpp'),
    path.join(
      COMMON_CPP_DIR,
      'reanimated/LayoutAnimations/LayoutRequestRates.cpp'
    ),
    '-o',
    programPathIn(buildDir),
  ]);
}

function routesOf(buildDir: string, requestTimesMs: number[]) {
  return execFileSync(programPathIn(buildDir), requestTimesMs.map(String), {
    encoding: 'utf8',
  })
    .trim()
    .split('\n');
}

function programPathIn(buildDir: string) {
  return path.join(buildDir, 'layout-request-rates');
}
