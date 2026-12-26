'use strict';
import type {
  AnimatableValue,
  Animation,
  AnimationCallback,
  EasingFunction,
  ReduceMotion,
  Timestamp,
} from '../commonTypes';
import type { EasingFunctionFactory } from '../Easing';
import { describeNativeTiming } from './nativeTiming';
import {
  assertEasingIsWorklet,
  defineAnimation,
  getReduceMotionForAnimation,
  safeMergeConfigs,
} from './util';

/**
 * The timing animation configuration.
 *
 * @param duration - Length of the animation (in milliseconds). Defaults to 300.
 * @param easing - An easing function which defines the animation curve.
 *   Defaults to `Easing.inOut(Easing.quad)`.
 * @param reduceMotion - Determines how the animation responds to the device's
 *   reduced motion accessibility setting. Default to `ReduceMotion.System` -
 *   {@link ReduceMotion}.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/animations/withTiming#config-
 */
interface TimingConfig {
  duration?: number | undefined;
  reduceMotion?: ReduceMotion | undefined;
  easing?: EasingFunction | EasingFunctionFactory | undefined;
}

export type WithTimingConfig = TimingConfig;

type DefaultTimingConfig = {
  [K in Exclude<keyof TimingConfig, 'reduceMotion'>]-?: Exclude<
    TimingConfig[K],
    undefined
  >;
};

/**
 * `Easing.inOut(Easing.quad)` as one function: the frame driver calls it for
 * each value in each frame.
 */
function defaultEasing(t: number): number {
  'worklet';
  return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
}

export interface TimingAnimation extends Animation<TimingAnimation> {
  type: string;
  easing: EasingFunction;
  startValue: AnimatableValue;
  startTime: Timestamp;
  progress: number;
  toValue: AnimatableValue;
  current: AnimatableValue;
}

interface InnerTimingAnimation extends Omit<
  TimingAnimation,
  'toValue' | 'current'
> {
  toValue: number;
  current: number;
}

// TODO TYPESCRIPT This is temporary type put in here to get rid of our .d.ts file
type withTimingType = <T extends AnimatableValue>(
  toValue: T,
  userConfig?: TimingConfig,
  callback?: AnimationCallback
) => T;

/**
 * Lets you create an animation based on duration and easing.
 *
 * A style change that React state drives can be a CSS transition
 * (`transitionProperty`), with no `withTiming` and no shared value.
 *
 * @param toValue - The value on which the animation will come at rest -
 *   {@link AnimatableValue}.
 * @param config - The timing animation configuration - {@link TimingConfig}.
 *   Defaults to {@link TimingConfig} default values.
 * @param callback - A function called on animation complete -
 *   {@link AnimationCallback}.
 * @returns An [animation
 *   object](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#animation-object)
 *   which holds the current state of the animation.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/animations/withTiming
 * @see https://docs.swmansion.com/react-native-reanimated/docs/css-transitions/overview
 */
export const withTiming = function (
  toValue: AnimatableValue,
  userConfig?: TimingConfig,
  callback?: AnimationCallback
): Animation<TimingAnimation> {
  'worklet';

  if (__DEV__ && userConfig?.easing) {
    assertEasingIsWorklet(userConfig.easing);
  }

  return defineAnimation<TimingAnimation>(toValue, () => {
    'worklet';
    const config = safeMergeConfigs<DefaultTimingConfig>(
      { duration: 300, easing: defaultEasing },
      userConfig
    );

    function timing(animation: InnerTimingAnimation, now: Timestamp): boolean {
      // eslint-disable-next-line @typescript-eslint/no-shadow
      const { toValue, startTime, startValue } = animation;
      let runtime = now - startTime;

      if (runtime < 0) {
        // `startTime` comes from `global.__frameTimestamp ||
        // global._getAnimationTimestamp()` (see `valueSetter`). An animation
        // started outside a frame flush - from a gesture callback, for
        // instance - takes the second branch and reads the clock at that
        // instant, while the frame that first progresses it passes its vsync
        // timestamp, which is earlier. The first tick then sees a small
        // negative runtime. This can potentially cause glitches during
        // animations.
        animation.startTime = now;
        runtime = 0;
      }

      if (runtime >= config.duration) {
        // reset startTime to avoid reusing finished animation config in `start` method
        animation.startTime = 0;
        animation.current = toValue;
        return true;
      }

      const normalizedTime = Math.min(
        Math.max(runtime / config.duration, 0),
        1
      );
      const progress = animation.easing(normalizedTime);
      animation.current =
        (startValue as number) + (toValue - (startValue as number)) * progress;
      return false;
    }

    function setStartTime(animation: TimingAnimation, now: Timestamp): void {
      animation.startTime = now - animation.elapsedAtStart;
    }

    function onStart(
      animation: TimingAnimation,
      value: number,
      now: Timestamp,
      previousAnimation: Animation<TimingAnimation>
    ): void {
      if (
        previousAnimation &&
        (previousAnimation as TimingAnimation).type === 'timing' &&
        (previousAnimation as TimingAnimation).toValue === toValue &&
        (previousAnimation as TimingAnimation).startTime
      ) {
        // to maintain continuity of timing animations we check if we are starting
        // new timing over the old one with the same parameters. If so, we want
        // to copy animation timeline properties
        animation.elapsedAtStart =
          now - (previousAnimation as TimingAnimation).startTime;
        animation.startValue = (
          previousAnimation as TimingAnimation
        ).startValue;
      } else {
        animation.elapsedAtStart = 0;
        animation.startValue = value;
      }
      setStartTime(animation, now);
      animation.current = value;
      if (typeof config.easing === 'object') {
        animation.easing = config.easing.factory();
      } else {
        animation.easing = config.easing;
      }
    }

    const animation = {
      type: 'timing',
      onFrame: timing,
      setStartTime,
      onStart: onStart as (animation: TimingAnimation, now: number) => boolean,
      progress: 0,
      toValue,
      startValue: 0,
      startTime: 0,
      easing: () => 0,
      current: toValue,
      callback,
      reduceMotion: getReduceMotionForAnimation(userConfig?.reduceMotion),
    } as TimingAnimation;
    const nativeTiming = describeNativeTiming?.(
      toValue,
      config,
      callback,
      userConfig?.reduceMotion
    );
    if (nativeTiming) {
      animation.__nativeTiming = nativeTiming;
    }
    return animation;
  });
} as withTimingType;
