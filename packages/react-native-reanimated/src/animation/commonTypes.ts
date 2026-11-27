'use strict';
import type {
  AnimatableValue,
  AnimatedStyle,
  Animation,
  AnimationCallback,
  AnimationObject,
  StyleProps,
  Timestamp,
} from '../commonTypes';

export interface HigherOrderAnimation {
  isHigherOrder?: boolean;
}

export type NextAnimation<T extends AnimationObject> = T | (() => T);

export interface ClampAnimation
  extends Animation<ClampAnimation>, HigherOrderAnimation {
  current: AnimatableValue;
}

export interface DelayAnimation
  extends Animation<DelayAnimation>, HigherOrderAnimation {
  startTime: Timestamp;
  started: boolean;
  previousAnimation: DelayAnimation | null;
  current: AnimatableValue;
}

export interface RepeatAnimation
  extends Animation<RepeatAnimation>, HigherOrderAnimation {
  reps: number;
  startValue: AnimatableValue;
  toValue?: AnimatableValue;
  previousAnimation?: RepeatAnimation;
}

export interface SequenceAnimation
  extends Animation<SequenceAnimation>, HigherOrderAnimation {
  animationIndex: number;
}

export interface StyleLayoutAnimation extends HigherOrderAnimation {
  current: StyleProps;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  styleAnimations: AnimatedStyle<any>;
  onFrame: (animation: StyleLayoutAnimation, timestamp: Timestamp) => boolean;
  onInit: (
    nextAnimation: StyleLayoutAnimation,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    current: AnimatedStyle<any>,
    previousAnimation: StyleLayoutAnimation
  ) => void;
  setStartTime: (animation: StyleLayoutAnimation, timestamp: Timestamp) => void;
  onStart: (
    nextAnimation: StyleLayoutAnimation,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    current: AnimatedStyle<any>,
    timestamp: Timestamp,
    previousAnimation: StyleLayoutAnimation
  ) => void;
  callback?: AnimationCallback;
}
