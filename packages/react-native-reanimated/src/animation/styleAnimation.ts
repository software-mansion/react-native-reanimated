'use strict';
import { ColorProperties } from '../Colors';
import { logger, processColor } from '../common';
import type {
  AnimatableValue,
  AnimatedStyle,
  Animation,
  AnimationObject,
  NestedObject,
  NestedObjectValues,
  Timestamp,
} from '../commonTypes';
import { Easing } from '../Easing';
import type { StyleLayoutAnimation } from './commonTypes';
import { withTiming } from './timing';
import { defineAnimation } from './util';

// resolves path to value for nested objects
// if path cannot be resolved returns undefined
function resolvePath<T>(
  obj: NestedObject<T>,
  path: AnimatableValue[] | AnimatableValue
): NestedObjectValues<T> | undefined {
  'worklet';
  const keys: AnimatableValue[] = Array.isArray(path) ? path : [path];
  return keys.reduce<NestedObjectValues<T> | undefined>((acc, current) => {
    if (Array.isArray(acc) && typeof current === 'number') {
      return acc[current];
    } else if (
      acc !== null &&
      typeof acc === 'object' &&
      (current as number | string) in acc
    ) {
      return (acc as { [key: string]: NestedObjectValues<T> })[
        current as number | string
      ];
    }
    return undefined;
  }, obj);
}

// set value at given path
type Path = Array<string | number> | string | number;
function setPath<T>(
  obj: NestedObject<T>,
  path: Path,
  value: NestedObjectValues<T>
): void {
  'worklet';
  const keys: Path = Array.isArray(path) ? path : [path];
  let currObj: NestedObjectValues<T> = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    // creates entry if there isn't one
    currObj = currObj as { [key: string]: NestedObjectValues<T> };
    if (!(keys[i] in currObj)) {
      // if next key is a number create an array
      if (typeof keys[i + 1] === 'number') {
        currObj[keys[i]] = [];
      } else {
        currObj[keys[i]] = {};
      }
    }
    currObj = currObj[keys[i]];
  }

  (currObj as { [key: string]: NestedObjectValues<T> })[keys[keys.length - 1]] =
    value;
}

interface NestedObjectEntry<T> {
  value: NestedObjectValues<T>;
  path: (string | number)[];
}

export type MovableStyleLayoutAnimation = StyleLayoutAnimation &
  Required<Pick<StyleLayoutAnimation, 'setStartTime'>>;

/** The animation of a style value that is no animation: the value shows at once. */
export function withPlainValue(value: AnimatableValue): AnimationObject {
  'worklet';
  return withTiming(value, {
    duration: 0,
    easing: Easing.linear,
  }) as AnimationObject;
}

export function withStyleAnimation(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  styleAnimations: AnimatedStyle<any>,
  callLeafCallback: (animation: AnimationObject, finished: boolean) => void,
  callback?: (finished: boolean) => void,
  startFromPreviousAnimation = false
): MovableStyleLayoutAnimation {
  'worklet';
  return defineAnimation<MovableStyleLayoutAnimation>({}, () => {
    'worklet';

    const onFrame = (
      animation: StyleLayoutAnimation,
      now: Timestamp
    ): boolean => {
      let stillGoing = false;
      const entriesToCheck: NestedObjectEntry<AnimationObject>[] = [
        { value: animation.styleAnimations, path: [] },
      ];
      while (entriesToCheck.length > 0) {
        const currentEntry: NestedObjectEntry<AnimationObject> =
          entriesToCheck.pop() as NestedObjectEntry<AnimationObject>;
        if (Array.isArray(currentEntry.value)) {
          for (let index = 0; index < currentEntry.value.length; index++) {
            entriesToCheck.push({
              value: currentEntry.value[index],
              path: currentEntry.path.concat(index),
            });
          }
        } else if (
          typeof currentEntry.value === 'object' &&
          currentEntry.value.onFrame === undefined
        ) {
          const { path } = currentEntry;
          for (const key of Object.keys(currentEntry.value)) {
            entriesToCheck.push({
              value: currentEntry.value[key],
              path: path.length === 0 ? [key] : path.concat(key),
            });
          }
        } else {
          const currentStyleAnimation: AnimationObject =
            currentEntry.value as AnimationObject;
          if (currentStyleAnimation.finished) {
            continue;
          }
          const finished = currentStyleAnimation.onFrame(
            currentStyleAnimation,
            now
          );
          if (finished) {
            currentStyleAnimation.finished = true;
            if (currentStyleAnimation.callback) {
              callLeafCallback(currentStyleAnimation, true);
            }
          } else {
            stillGoing = true;
          }

          // When working with animations changing colors, we need to make sure that each one of them begins with a rgba, not a processed number.
          // Thus, we only set the path to a processed color, but currentStyleAnimation.current stays as rgba.
          const { path } = currentEntry;
          const isAnimatingColorProp =
            ColorProperties.has(path[0] as string) ||
            (path[0] === 'boxShadow' && path.length > 2 && path[2] === 'color');
          const { current } = animation;
          const value = isAnimatingColorProp
            ? processColor(currentStyleAnimation.current)
            : currentStyleAnimation.current;
          if (path.length === 1) {
            current[path[0]] = value;
          } else {
            setPath(current, path, value);
          }
        }
      }
      return !stillGoing;
    };

    const onStart = (
      animation: StyleLayoutAnimation,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      value: AnimatedStyle<any>,
      now: Timestamp,
      previousAnimation: StyleLayoutAnimation
    ): void => {
      const entriesToCheck: NestedObjectEntry<
        AnimationObject | AnimatableValue
      >[] = [{ value: styleAnimations, path: [] }];
      while (entriesToCheck.length > 0) {
        const currentEntry: NestedObjectEntry<
          AnimationObject | AnimatableValue
        > = entriesToCheck.pop() as NestedObjectEntry<
          AnimationObject | AnimatableValue
        >;
        if (Array.isArray(currentEntry.value)) {
          for (let index = 0; index < currentEntry.value.length; index++) {
            entriesToCheck.push({
              value: currentEntry.value[index],
              path: currentEntry.path.concat(index),
            });
          }
        } else if (
          typeof currentEntry.value === 'object' &&
          currentEntry.value.onStart === undefined
        ) {
          const { path } = currentEntry;
          for (const key of Object.keys(currentEntry.value)) {
            entriesToCheck.push({
              value: currentEntry.value[key],
              path: path.length === 0 ? [key] : path.concat(key),
            });
          }
        } else {
          const prevAnimation = previousAnimation
            ? resolvePath(previousAnimation.styleAnimations, currentEntry.path)
            : undefined;
          let prevVal = resolvePath(value, currentEntry.path);
          if (
            prevAnimation &&
            (prevVal === undefined ||
              (startFromPreviousAnimation &&
                (prevAnimation as AnimationObject).onStart !== undefined))
          ) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            prevVal = (prevAnimation as any).current;
          }
          if (__DEV__) {
            if (prevVal === undefined) {
              logger.warn(
                `Initial values for animation are missing for property ${currentEntry.path.join(
                  '.'
                )}`
              );
            }
          }
          setPath(animation.current, currentEntry.path, prevVal);
          let currentAnimation: AnimationObject;
          if (
            typeof currentEntry.value !== 'object' ||
            !currentEntry.value.onStart
          ) {
            currentAnimation = withPlainValue(
              currentEntry.value as AnimatableValue
            );
            setPath(
              animation.styleAnimations,
              currentEntry.path,
              currentAnimation
            );
          } else {
            currentAnimation = currentEntry.value as Animation<AnimationObject>;
          }
          currentAnimation.onStart(
            currentAnimation,
            prevVal,
            now,
            prevAnimation
          );
        }
      }
    };

    // A finished property keeps the start it finished with, which a retarget
    // reads to decide whether it continues that property's animation.
    const setStartTime = (
      animation: StyleLayoutAnimation,
      now: Timestamp
    ): void => {
      const entriesToCheck: NestedObjectValues<AnimationObject>[] = [
        animation.styleAnimations,
      ];
      while (entriesToCheck.length > 0) {
        const entry = entriesToCheck.pop();
        if (Array.isArray(entry)) {
          entriesToCheck.push(...entry);
        } else if (typeof entry !== 'object' || entry === null) {
          continue;
        } else if (entry.onFrame === undefined) {
          entriesToCheck.push(...Object.values(entry));
        } else if (!entry.finished) {
          const styleAnimation = entry as AnimationObject;
          styleAnimation.setStartTime?.(styleAnimation, now);
        }
      }
    };

    const styleAnimationCallback = (finished: boolean): void => {
      if (!finished) {
        const animationsToCheck: NestedObjectValues<AnimationObject>[] = [
          styleAnimations,
        ];
        while (animationsToCheck.length > 0) {
          const currentAnimation: NestedObjectValues<AnimationObject> =
            animationsToCheck.pop() as NestedObjectValues<AnimationObject>;
          if (Array.isArray(currentAnimation)) {
            for (const element of currentAnimation) {
              animationsToCheck.push(element);
            }
          } else if (
            typeof currentAnimation === 'object' &&
            currentAnimation.onStart === undefined
          ) {
            for (const value of Object.values(currentAnimation)) {
              animationsToCheck.push(value);
            }
          } else {
            const currentStyleAnimation: AnimationObject =
              currentAnimation as AnimationObject;
            if (
              !currentStyleAnimation.finished &&
              currentStyleAnimation.callback
            ) {
              callLeafCallback(currentStyleAnimation, false);
            }
          }
        }
      }
      callback?.(finished);
    };

    return {
      isHigherOrder: true,
      onFrame,
      setStartTime,
      onStart,
      current: {},
      styleAnimations,
      callback: styleAnimationCallback,
    } as MovableStyleLayoutAnimation;
  });
}
