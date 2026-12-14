import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { RemoteFunctionError } from '../errors';
import { simulate } from '../index';
import type { SimulateOptions, Snapshot } from '../types';

const API_SCHEDULE_ON_MAIN = join(
  __dirname,
  '..',
  '..',
  '..',
  'versioned_docs',
  'version-1.0',
  'threading',
  '_examples',
  'apiScheduleOnMain.js'
);

function runScheduleOnMain(options?: SimulateOptions): Snapshot[] {
  return simulate(
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require(API_SCHEDULE_ON_MAIN),
    readFileSync(API_SCHEDULE_ON_MAIN, 'utf8'),
    options
  );
}

function mainRuntimeLabel(snapshots: Snapshot[]): string | undefined {
  return snapshots[0].cores.find((core) => core.id === 'rn')?.label;
}

function scheduledApis(snapshots: Snapshot[]): string[] {
  return snapshots.flatMap((snapshot) =>
    snapshot.events.flatMap((event) =>
      event.type === 'scheduled' && event.target === 'rn' ? [event.api] : []
    )
  );
}

describe('Main Runtime naming', () => {
  it('labels the runtime of the JS thread as the RN Runtime by default', () => {
    assert.equal(mainRuntimeLabel(runScheduleOnMain()), 'RN Runtime');
  });

  it('labels the runtime of the JS thread as the Main Runtime when asked', () => {
    assert.equal(
      mainRuntimeLabel(runScheduleOnMain({ mainRuntimeName: 'Main' })),
      'Main Runtime'
    );
  });

  it('runs a scheduleOnMain snippet and reports the scheduleOnMain API', () => {
    const snapshots = runScheduleOnMain({ mainRuntimeName: 'Main' });
    assert.deepEqual(scheduledApis(snapshots), ['scheduleOnMain']);
    assert.ok(snapshots.at(-1)!.finished);
  });

  it('names scheduleOnRN in the Remote Function explanation by default', () => {
    assert.equal(
      new RemoteFunctionError('setCount', 'UI').explanation,
      'setCount belongs to the RN Runtime. Use scheduleOnRN to call it from a Worklet Runtime.'
    );
  });

  it('names scheduleOnMain in the Remote Function explanation for the Main Runtime', () => {
    assert.equal(
      new RemoteFunctionError('setCount', 'UI', 'Main').explanation,
      'setCount belongs to the Main Runtime. Use scheduleOnMain to call it from a Worklet Runtime.'
    );
  });
});
