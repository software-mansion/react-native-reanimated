import { Platform } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import {
  cancelAnimation,
  Easing,
  makeMutable,
  ReduceMotion,
  withSpring,
  withTiming,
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

const TIMING_DURATION_MS = 60000;
const FULL_SPEED_MS = 500;
const MAX_CLOCK_JUMP_MS = CLOCK_LAG_MS / 2;

type Observation = { start: number; frame: number; value: number };
type TimingSample = { realMs: number; animationMs: number };

const androidTest = Platform.OS === 'android' ? test : test.skip;

describe('withSpring with slow animations', () => {
  androidTest('moves when it starts outside a frame', async () => {
    const progress = makeMutable(0);
    const wasEnabled = setSlowAnimations(true);
    try {
      await wait(CLOCK_LAG_MS);

      const { start, frame, value } = await observeSpring(progress);

      expect(frame >= start).toBe(true);
      expect(value > 0).toBe(true);
    } finally {
      cancelAnimation(progress);
      setSlowAnimations(wasEnabled);
    }
  });
});

describe('withTiming with slow animations', () => {
  androidTest('continues without a jump when the speed changes', async () => {
    const progress = makeMutable(0);
    const wasEnabled = setSlowAnimations(true);
    try {
      progress.value = withTiming(TIMING_DURATION_MS, {
        duration: TIMING_DURATION_MS,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      });
      await wait(CLOCK_LAG_MS);
      const slow = await sampleTiming(progress);

      setSlowAnimations(false);
      const afterDisable = await sampleTiming(progress);
      expectNoJump(slow, afterDisable);

      await wait(FULL_SPEED_MS);
      const fullSpeed = await sampleTiming(progress);
      expectNoJump(afterDisable, fullSpeed);
      expectFullSpeed(afterDisable, fullSpeed);

      setSlowAnimations(true);
      const afterEnable = await sampleTiming(progress);
      expectNoJump(fullSpeed, afterEnable);
    } finally {
      cancelAnimation(progress);
      setSlowAnimations(wasEnabled);
    }
  });
});

function setSlowAnimations(enabled: boolean) {
  const wasEnabled = !toggleSlowAnimationsOnUIRuntime();
  if (wasEnabled === enabled) {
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

function sampleTiming(progress: SharedValue<number>) {
  const sampled = new Promise<TimingSample>((resolve) => {
    runOnUISync(() => {
      'worklet';
      requestAnimationFrame(() => {
        scheduleOnRN(resolve, {
          realMs: performance.now(),
          animationMs: progress.value,
        });
      });
    });
  });
  return withTimeout(sampled, { description: 'a frame of the timing' });
}

function expectNoJump(from: TimingSample, to: TimingSample) {
  const realMs = to.realMs - from.realMs;
  const animationMs = to.animationMs - from.animationMs;
  expect(animationMs > 0).toBe(true);
  expect(animationMs).toBeWithinRange(0, realMs + MAX_CLOCK_JUMP_MS);
}

function expectFullSpeed(from: TimingSample, to: TimingSample) {
  const realMs = to.realMs - from.realMs;
  const animationMs = to.animationMs - from.animationMs;
  expect(animationMs).toBeWithinRange(realMs / 2, Number.MAX_SAFE_INTEGER);
}
