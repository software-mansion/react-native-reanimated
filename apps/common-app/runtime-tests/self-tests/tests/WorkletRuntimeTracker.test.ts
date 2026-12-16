import type { Synchronizable } from 'react-native-worklets';
import { createSynchronizable, scheduleOnRuntime } from 'react-native-worklets';

import { describe, expect, test, wait } from '../../ReJest/RuntimeTestsApi';
import { WorkletRuntimeTracker } from '../../ReJest/TestRunner/WorkletRuntimeTracker';

const DESTRUCTION_TIMEOUT_MS = 5000;
const UPPER_BOUND_MS = 2 * DESTRUCTION_TIMEOUT_MS;
const START_TIMEOUT_MS = 5000;
const START_POLL_MS = 10;

describe('Worklet Runtime tracker', () => {
  test('reports a runtime that stays busy past the deadline without waiting for it', async () => {
    const tracker = new WorkletRuntimeTracker();
    const started = createSynchronizable(false);
    const release = createSynchronizable(false);
    tracker.startTracking();
    const runtimeId = startBusyRuntime(tracker, started, release);

    try {
      expect(await waitUntilStarted(started)).toBe(true);
      const start = Date.now();
      const alive = await tracker.stopTrackingAndFindAlive();
      const elapsed = Date.now() - start;

      expect(alive.length).toBe(1);
      expect(alive[0].runtimeId).toBe(runtimeId);
      expect(elapsed >= DESTRUCTION_TIMEOUT_MS).toBe(true);
      expect(elapsed < UPPER_BOUND_MS).toBe(true);
    } finally {
      release.setBlocking(true);
    }
  });
});

function startBusyRuntime(
  tracker: WorkletRuntimeTracker,
  started: Synchronizable<boolean>,
  release: Synchronizable<boolean>
) {
  const [runtime] = tracker.createRuntimes(1, 'busy runtime');
  scheduleOnRuntime(runtime, () => {
    'worklet';
    started.setBlocking(true);
    const giveUpAt = Date.now() + UPPER_BOUND_MS + START_TIMEOUT_MS;
    let released = release.getBlocking();
    while (!released && Date.now() < giveUpAt) {
      released = release.getBlocking();
    }
  });
  return runtime.runtimeId;
}

async function waitUntilStarted(started: Synchronizable<boolean>) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!started.getBlocking()) {
    if (Date.now() >= deadline) {
      return false;
    }
    await wait(START_POLL_MS);
  }
  return true;
}
