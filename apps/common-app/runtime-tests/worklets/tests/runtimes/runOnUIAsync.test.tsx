/* eslint-disable @typescript-eslint/no-floating-promises */
import {
  runOnUIAsync,
  scheduleOnMain,
  scheduleOnRuntime,
  scheduleOnUI,
} from 'react-native-worklets';

import {
  beforeEach,
  describe,
  expect,
  getWorkletRuntimesFromPool,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

describe('runOnUIAsync', () => {
  const PASS_NOTIFICATION = 'PASS';
  const FAIL_NOTIFICATION = 'FAIL';
  let value = 0;
  let reason = '';

  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  const callbackPass = (num: number) => {
    value = num;
    notify(PASS_NOTIFICATION);
  };

  const callbackFail = (rea: string) => {
    reason = rea;
    notify(FAIL_NOTIFICATION);
  };

  beforeEach(() => {
    value = 0;
    reason = '';
  });

  test('schedules on Main Runtime to UI Runtime', async () => {
    const result = await runOnUIAsync(() => {
      'worklet';
      return 42;
    });

    expect(result).toBe(42);
  });

  test('rejects when scheduling on Main Runtime to UI Runtime with error', async () => {
    try {
      await runOnUIAsync(() => {
        'worklet';
        throw new Error('test error');
      });
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }

    expect(reason).toBe('test error');
  });

  test('schedules on UI Runtime to UI Runtime', async () => {
    scheduleOnUI(() => {
      'worklet';
      runOnUIAsync(() => {
        'worklet';
        return 42;
      }).then((result) => {
        scheduleOnMain(callbackPass, result);
      });
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });

  test('rejects when scheduling on UI Runtime to UI Runtime with error', async () => {
    scheduleOnUI(() => {
      'worklet';
      runOnUIAsync(() => {
        'worklet';
        throw new Error('test error');
      })
        .then((result) => {
          scheduleOnMain(callbackPass, result);
        })
        .catch((error: unknown) => {
          scheduleOnMain(
            callbackFail,
            error instanceof Error ? error.message : String(error)
          );
        });
    });

    await waitForNotification(FAIL_NOTIFICATION);
    expect(reason).toBe('test error');
  });

  test('schedules on Worker Runtime to UI Runtime', async () => {
    scheduleOnRuntime(workletRuntime, () => {
      'worklet';
      runOnUIAsync(() => {
        'worklet';
        return 42;
      }).then((result) => {
        scheduleOnMain(callbackPass, result);
      });
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });

  test('rejects when scheduling on Worker Runtime to UI Runtime with error', async () => {
    scheduleOnRuntime(workletRuntime, () => {
      'worklet';
      runOnUIAsync(() => {
        'worklet';
        throw new Error('test error');
      })
        .then((result) => {
          scheduleOnMain(callbackPass, result);
        })
        .catch((error: unknown) => {
          scheduleOnMain(
            callbackFail,
            error instanceof Error ? error.message : String(error)
          );
        });
    });

    await waitForNotification(FAIL_NOTIFICATION);
    expect(reason).toBe('test error');
  });
});
