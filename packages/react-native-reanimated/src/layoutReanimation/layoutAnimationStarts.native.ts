'use strict';

import { scheduleOnRN } from 'react-native-worklets';

import type { MovableStyleLayoutAnimation } from '../animation/styleAnimation';
import type { Timestamp } from '../commonTypes';
import type { AnimationState } from '../valueSetter';

// Android moves the start of an animator whose first frame is two frames
// (at 60 Hz) late.
const MIN_BLOCKED_TIME = 33;

export type LayoutBatch = {
  timestamp: Timestamp;
  nativeFrameLagMs?: number;
};

export type LayoutAnimationStart = LayoutBatch & {
  firstFrameTimestamp?: Timestamp;
};

// The start can run in a mount that blocks the main thread for longer than
// the animation. Its first frame can carry a timestamp from before the block,
// so the block is measured on the clock.
export function startAtLateFirstFrame(
  animation: MovableStyleLayoutAnimation,
  start: LayoutAnimationStart
) {
  'worklet';
  const { onFrame, setStartTime } = animation;
  animation.onFrame = (self, timestamp) => {
    self.onFrame = onFrame;
    start.firstFrameTimestamp ??= global._getAnimationTimestamp();
    if (start.firstFrameTimestamp - start.timestamp < MIN_BLOCKED_TIME) {
      return onFrame(self, timestamp);
    }
    setStartTime(self, start.firstFrameTimestamp);
    return onFrame(self, start.firstFrameTimestamp);
  };
}

export type LayoutAnimationValue<T> = AnimationState<T> & {
  onChange?: ((value: T) => void) | undefined;
};

export function makeLayoutAnimationValue<T>(
  initial: T
): LayoutAnimationValue<T> {
  'worklet';
  const state: LayoutAnimationValue<T> = {
    value: initial,
    _animation: null,
    get _value() {
      return state.value;
    },
    set _value(value: T) {
      state.value = value;
      state.onChange?.(value);
    },
  };
  return state;
}

export function reportLayoutError(error: unknown) {
  'worklet';
  try {
    scheduleOnRN(
      reportFatalError,
      error instanceof Error
        ? error
        : new Error(`[Reanimated] ${String(error)}`)
    );
  } catch {
    scheduleOnRN(
      reportFatalError,
      new Error('[Reanimated] Cannot copy the layout animation error.')
    );
  }
}

function reportFatalError(error: Error) {
  // @ts-expect-error React Native does not declare ErrorUtils on the global object.
  globalThis.ErrorUtils.reportFatalError(error);
}

export function callLayoutCallback(
  animation: { callback?: ((finished: boolean) => void) | undefined },
  finished: boolean
) {
  'worklet';
  try {
    animation.callback?.(finished);
  } catch (error) {
    reportLayoutError(error);
  }
}
