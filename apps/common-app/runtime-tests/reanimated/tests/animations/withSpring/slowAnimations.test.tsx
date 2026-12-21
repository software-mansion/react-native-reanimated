import { Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import {
  cancelAnimation,
  makeMutable,
  ReduceMotion,
  withSpring,
} from 'react-native-reanimated';
import {
  runOnUISync,
  scheduleOnRN,
  toggleSlowAnimationsOnUIRuntime,
} from 'react-native-worklets';

import {
  describe,
  expect,
  test,
  wait,
} from '../../../../ReJest/RuntimeTestsApi';
import { withTimeout } from '../../../../ReJest/utils/waitFor';

const CLOCK_LAG_MS = 1000;
const OBSERVED_FRAMES = 10;
const TARGET = 100;

type Observation = { start: number; frame: number; value: number };

const androidTest = Platform.OS === 'android' ? test : test.skip;

describe('withSpring with slow animations', () => {
  androidTest('moves when it starts outside a frame', async () => {
    const progress = makeMutable(0);
    const wasEnabled = enableSlowAnimations();
    try {
      await wait(CLOCK_LAG_MS);

      const { start, frame, value } = await observeSpring(progress);

      expect(frame >= start).toBe(true);
      expect(value > 0).toBe(true);
    } finally {
      cancelAnimation(progress);
      if (!wasEnabled) {
        toggleSlowAnimationsOnUIRuntime();
      }
    }
  });
});

function enableSlowAnimations() {
  const wasEnabled = !toggleSlowAnimationsOnUIRuntime();
  if (wasEnabled) {
    toggleSlowAnimationsOnUIRuntime();
  }
  return wasEnabled;
}

function observeSpring(progress: SharedValue<number>) {
  const observed = new Promise<Observation>((resolve) => {
    runOnUISync(() => {
      'worklet';
      const start = globalThis._getAnimationTimestamp();
      progress.value = withSpring(TARGET, {
        reduceMotion: ReduceMotion.Never,
      });

      let remaining = OBSERVED_FRAMES;
      const onFrame = (frame: number) => {
        remaining -= 1;
        if (remaining > 0) {
          requestAnimationFrame(onFrame);
        } else {
          scheduleOnRN(resolve, { start, frame, value: progress.value });
        }
      };
      requestAnimationFrame(onFrame);
    });
  });
  return withTimeout(observed, {
    description: `${OBSERVED_FRAMES} frames of the spring`,
  });
}
