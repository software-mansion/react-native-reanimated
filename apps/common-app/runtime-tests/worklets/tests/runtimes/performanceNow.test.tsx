import { Platform } from 'react-native';
import { runOnRuntimeSync, runOnUISync } from 'react-native-worklets';

import {
  describe,
  expect,
  getWorkletRuntimesFromPool,
  test,
} from '../../../ReJest/RuntimeTestsApi';

describe('performance.now', () => {
  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  test('uses the same clock on the UI Runtime as on the Main Runtime', () => {
    const mainBefore = performance.now();
    const uiNow = runOnUISync(() => {
      'worklet';
      return performance.now();
    });
    const mainAfter = performance.now();

    expect(uiNow).toBeWithinRange(mainBefore, mainAfter);
  });

  test('uses the same clock on a Worker Runtime as on the Main Runtime', () => {
    const mainBefore = performance.now();
    const workerNow = runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      return performance.now();
    });
    const mainAfter = performance.now();

    expect(workerNow).toBeWithinRange(mainBefore, mainAfter);
  });
});

describe('UI Runtime timer clock', () => {
  test('uses the clock of React Native timers on this platform', () => {
    const readMainClock =
      Platform.OS === 'android' ? () => performance.now() : () => Date.now();
    const mainBefore = Math.floor(readMainClock());
    const timerNow = runOnUISync(() => {
      'worklet';
      return globalThis.__getTimerTimestamp();
    });
    const mainAfter = Math.floor(readMainClock()) + 1;

    expect(timerNow).toBeWithinRange(mainBefore, mainAfter);
  });
});

declare global {
  var __getTimerTimestamp: () => number;
}
