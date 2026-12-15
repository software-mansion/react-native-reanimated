import {
  runOnUISync,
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

describe('runOnUISync', () => {
  const PASS_NOTIFICATION = 'PASS';
  let value = 0;

  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  const callbackPass = (num: number) => {
    value = num;
    notify(PASS_NOTIFICATION);
  };

  beforeEach(() => {
    value = 0;
  });

  test('schedules on Main Runtime to UI Runtime', () => {
    const result = runOnUISync(() => {
      'worklet';
      return 42;
    });

    expect(result).toBe(42);
  });

  test('schedules on UI Runtime to UI Runtime', async () => {
    scheduleOnUI(() => {
      'worklet';

      const result = runOnUISync(() => {
        'worklet';
        return 42;
      });

      scheduleOnMain(callbackPass, result);
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });

  test('schedules on Worker Runtime to UI Runtime', async () => {
    scheduleOnRuntime(workletRuntime, () => {
      'worklet';

      const result = runOnUISync(() => {
        'worklet';
        return 42;
      });

      scheduleOnMain(callbackPass, result);
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });
});
