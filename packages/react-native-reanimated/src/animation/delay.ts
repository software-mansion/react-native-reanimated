'use strict';
import type {
  AnimatableValue,
  Animation,
  AnimationObject,
  ReduceMotion,
  Timestamp,
} from '../commonTypes';
import type { DelayAnimation } from './commonTypes';
import { delayNativeTiming } from './nativeTiming';
import { defineAnimation, getReduceMotionForAnimation } from './util';

interface InnerDelayAnimation extends DelayAnimation {
  previousAnimationLag: Timestamp;
}

// TODO TYPESCRIPT This is a temporary type to get rid of .d.ts file.
type withDelayType = <T extends AnimatableValue>(
  delayMs: number,
  delayedAnimation: T,
  reduceMotion?: ReduceMotion
) => T;

/**
 * An animation modifier that lets you start an animation with a delay.
 *
 * @param delayMs - Duration (in milliseconds) before the animation starts.
 * @param nextAnimation - The animation to delay.
 * @param reduceMotion - Determines how the animation responds to the device's
 *   reduced motion accessibility setting. Default to `ReduceMotion.System` -
 *   {@link ReduceMotion}.
 * @returns An [animation
 *   object](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#animation-object)
 *   which holds the current state of the animation.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/animations/withDelay
 */
export const withDelay = function <T extends AnimationObject>(
  delayMs: number,
  _nextAnimation: T | (() => T),
  reduceMotion?: ReduceMotion
): Animation<DelayAnimation> {
  'worklet';
  return defineAnimation<InnerDelayAnimation, T>(
    _nextAnimation,
    (): InnerDelayAnimation => {
      'worklet';
      const nextAnimation =
        typeof _nextAnimation === 'function'
          ? _nextAnimation()
          : _nextAnimation;

      function delay(animation: DelayAnimation, now: Timestamp): boolean {
        const { startTime, started, previousAnimation, previousAnimationLag } =
          animation as InnerDelayAnimation;
        const current: AnimatableValue = animation.current;
        if (now - startTime >= delayMs || animation.reduceMotion) {
          if (!started) {
            // A continuation reads the clock of the animation it replaces.
            const lag = previousAnimation ? previousAnimationLag : 0;
            nextAnimation.onStart(
              nextAnimation,
              current,
              now - lag,
              previousAnimation!
            );
            if (lag !== 0) {
              nextAnimation.setStartTime?.(nextAnimation, now);
            }
            animation.previousAnimation = null;
            animation.started = true;
          }
          const finished = nextAnimation.onFrame(nextAnimation, now);
          animation.current = nextAnimation.current!;
          return finished;
        } else if (previousAnimation) {
          const finished =
            previousAnimation.finished ||
            previousAnimation.onFrame(
              previousAnimation,
              now - previousAnimationLag
            );
          animation.current = previousAnimation.current;
          if (finished) {
            animation.previousAnimation = null;
          }
        }
        return false;
      }

      function onStart(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        animation: Animation<any>,
        value: AnimatableValue,
        now: Timestamp,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        previousAnimation: Animation<any> | null
      ): void {
        animation.startTime = now;
        animation.previousAnimationLag = 0;
        animation.started = false;
        animation.current = value;
        if (previousAnimation === animation) {
          animation.previousAnimation = previousAnimation.previousAnimation;
        } else {
          animation.previousAnimation = previousAnimation;
        }

        // child animations inherit the setting, unless they already have it defined
        // they will have it defined only if the user used the `reduceMotion` prop
        if (nextAnimation.reduceMotion === undefined) {
          nextAnimation.reduceMotion = animation.reduceMotion;
        }
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      function setStartTime(animation: Animation<any>, now: Timestamp): void {
        // The animation this delay waits on keeps its progress across the move.
        animation.previousAnimationLag += now - animation.startTime;
        animation.startTime = now;
        if (animation.started) {
          nextAnimation.setStartTime?.(nextAnimation, now);
        }
      }

      const callback = (finished?: boolean): void => {
        if (nextAnimation.callback) {
          nextAnimation.callback(finished);
        }
      };

      const animation: InnerDelayAnimation = {
        isHigherOrder: true,
        onFrame: delay,
        setStartTime,
        onStart,
        current: nextAnimation.current!,
        callback,
        previousAnimation: null,
        previousAnimationLag: 0,
        startTime: 0,
        started: false,
        reduceMotion: getReduceMotionForAnimation(reduceMotion),
      };
      const nativeTiming = delayNativeTiming?.(
        delayMs,
        nextAnimation,
        reduceMotion
      );
      if (nativeTiming) {
        animation.__nativeTiming = nativeTiming;
      }
      return animation;
    }
  );
} as withDelayType;
