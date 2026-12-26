'use strict';

import type { ShareableHost } from 'react-native-worklets';
import { scheduleOnRN } from 'react-native-worklets';

import type { MovableStyleLayoutAnimation } from '../animation/styleAnimation';
import type { Mutable, Timestamp } from '../commonTypes';
import { mutableHostDecorator } from '../mutablesCommon';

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

export function makeMutableUI<TValue>(initial: TValue): Mutable<TValue> {
  'worklet';
  return mutableHostDecorator({
    value: initial,
  } as ShareableHost<TValue> & Mutable<TValue>);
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
