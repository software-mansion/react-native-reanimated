import {
  scheduleOnRuntime,
  scheduleOnRN,
  scheduleOnUI,
  runOnRuntimeSync,
} from 'react-native-worklets';
import {
  beforeEach,
  describe,
  expect,
  getWorkletRuntimeFromPool,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

describe('scheduleOnRuntime', () => {
  const PASS_NOTIFICATION = 'PASS';
  let value = 0;

  const workletRuntime1 = getWorkletRuntimeFromPool('test');
  const workletRuntime2 = getWorkletRuntimeFromPool('test2');

  const callbackPass = (num: number) => {
    value = num;
    notify(PASS_NOTIFICATION);
  };

  beforeEach(() => {
    value = 0;

    [workletRuntime1, workletRuntime2].forEach((runtime) => {
      runOnRuntimeSync(runtime, () => {
        'worklet';
        // TODO: fix worklet re-serialization outside of Bundle Mode
        globalThis.scheduleOnRN = scheduleOnRN;
      });
    });
  });

  test('schedules on RN Runtime to a Worker Runtime', async () => {
    scheduleOnRuntime(workletRuntime1, () => {
      'worklet';
      scheduleOnRN(callbackPass, 42);
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });

  test('schedules on UI Runtime to a Worker Runtime', async () => {
    scheduleOnUI(() => {
      'worklet';

      scheduleOnRuntime(workletRuntime1, () => {
        'worklet';
        globalThis.scheduleOnRN(callbackPass, 42);
      });
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });

  test('schedules between different Worker Runtimes only in Bundle Mode', async () => {
    if (!globalThis._WORKLETS_BUNDLE_MODE_ENABLED) {
      const result = runOnRuntimeSync(workletRuntime1, () => {
        'worklet';
        try {
          scheduleOnRuntime(workletRuntime2, () => {
            'worklet';
          });
          return '';
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      });

      expect(result).toBe(
        '[Worklets] Scheduling between Worker Runtimes requires Bundle Mode.'
      );
      return;
    }

    scheduleOnRuntime(workletRuntime1, () => {
      'worklet';

      scheduleOnRuntime(workletRuntime2, () => {
        'worklet';
        globalThis.scheduleOnRN(callbackPass, 42);
      });
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });
});
