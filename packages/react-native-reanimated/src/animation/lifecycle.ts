'use strict';
import type { AnimationObject, Timestamp } from '../commonTypes';

export function initAndSetStartTime<T>(
  animation: AnimationObject<T>,
  value: unknown,
  timestamp: Timestamp,
  previousAnimation: unknown
): void {
  'worklet';
  animation.onInit!(animation, value, previousAnimation);
  animation.setStartTime!(animation, timestamp);
}

export function initAnimation<T>(
  animation: AnimationObject<T>,
  value: unknown,
  previousAnimation: unknown
): void {
  'worklet';
  if (animation.setStartTime) {
    animation.onInit!(animation, value, previousAnimation);
  } else {
    // Without `setStartTime`, the animation prepares itself in `onStart`.
    animation.pendingStart = { value, previousAnimation };
  }
}

export function startAnimation<T>(
  animation: AnimationObject<T>,
  timestamp: Timestamp
): void {
  'worklet';
  if (animation.setStartTime) {
    animation.setStartTime(animation, timestamp);
    return;
  }
  // Its start time cannot change after it starts.
  const { pendingStart } = animation;
  if (pendingStart) {
    animation.pendingStart = undefined;
    animation.onStart(
      animation,
      pendingStart.value,
      timestamp,
      pendingStart.previousAnimation
    );
  }
}
