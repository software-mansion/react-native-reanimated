import { createSynchronizable, scheduleOnRuntime } from 'react-native-worklets';

import { describe, expect, test } from '../../ReJest/RuntimeTestsApi';
import { WorkletRuntimeTracker } from '../../ReJest/TestRunner/WorkletRuntimeTracker';

const DESTRUCTION_TIMEOUT_MS = 5000;

describe('Worklet Runtime tracker', () => {
  test('reports a runtime that stays busy past the deadline without waiting for it', async () => {
    const tracker = new WorkletRuntimeTracker();
    const release = createSynchronizable(false);
    tracker.startTracking();
    const runtimeId = startBusyRuntime(tracker, release);
    const start = Date.now();

    try {
      const alive = await tracker.stopTrackingAndFindAlive();
      const elapsed = Date.now() - start;

      expect(alive.length).toBe(1);
      expect(alive[0].runtimeId).toBe(runtimeId);
      expect(elapsed >= DESTRUCTION_TIMEOUT_MS).toBe(true);
      expect(elapsed < 2 * DESTRUCTION_TIMEOUT_MS).toBe(true);
    } finally {
      release.setBlocking(true);
    }
  });
});

function startBusyRuntime(
  tracker: WorkletRuntimeTracker,
  release: ReturnType<typeof createSynchronizable<boolean>>
) {
  const [runtime] = tracker.createRuntimes(1, 'busy runtime');
  scheduleOnRuntime(runtime, () => {
    'worklet';
    let released = release.getBlocking();
    while (!released) {
      released = release.getBlocking();
    }
  });
  return runtime.runtimeId;
}
