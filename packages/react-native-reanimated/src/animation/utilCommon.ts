/* eslint-disable @typescript-eslint/no-shadow */
'use strict';
import type { ParsedColorArray } from '../Colors';
import {
  clampRGBA,
  convertToRGBA,
  normalizeColor,
  rgbaArrayToRGBAColor,
  toGammaSpace,
  toLinearSpace,
} from '../Colors';
import type { ConfigInput } from '../common';
import { logger } from '../common';
import type {
  AnimatableValue,
  AnimatableValueObject,
  Animation,
  AnimationObject,
  Timestamp,
} from '../commonTypes';
import { ReduceMotion } from '../commonTypes';
import { ReducedMotionManager } from '../ReducedMotion';
import type { HigherOrderAnimation, StyleLayoutAnimation } from './commonTypes';
import type { AffineMatrixFlat } from './transformationMatrix/matrixUtils';
import {
  interpolateMatrix,
  prepareMatrixInterpolation,
  isAffineMatrixFlat,
} from './transformationMatrix/matrixUtils';

/**
 * This variable has to be an object, because it can't be changed for the
 * worklets if it's a primitive value. We also have to bind it to a separate
 * object to prevent from freezing it in development.
 */
export const IN_STYLE_UPDATER = { current: false };

const LAYOUT_ANIMATION_SUPPORTED_PROPS = {
  originX: true,
  originY: true,
  width: true,
  height: true,
  borderRadius: true,
  globalOriginX: true,
  globalOriginY: true,
  opacity: true,
  transform: true,
  backgroundColor: true,
  contentOpacity: true,
  fontSize: true,
  sharedTransitionGeometryProgress: true,
  sharedTransitionClipProgress: true,
  clipOriginX: true,
  clipOriginY: true,
  clipWidth: true,
  clipHeight: true,
  clipBorderRadius: true,
};

type LayoutAnimationProp = keyof typeof LAYOUT_ANIMATION_SUPPORTED_PROPS;

export function isValidLayoutAnimationProp(prop: string) {
  'worklet';
  return (prop as LayoutAnimationProp) in LAYOUT_ANIMATION_SUPPORTED_PROPS;
}

// is-tree-shakable-suppress
if (__DEV__ && ReducedMotionManager.jsValue) {
  logger.warn(
    `Reduced motion setting is enabled on this device. This warning is visible only in the development mode. Some animations will be disabled by default. You can override the behavior for individual animations, see https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#reduced-motion-setting-is-enabled-on-this-device.`
  );
}

export function initialUpdaterRun<T>(updater: () => T) {
  IN_STYLE_UPDATER.current = true;
  try {
    return updater();
  } finally {
    IN_STYLE_UPDATER.current = false;
  }
}

interface RecognizedPrefixSuffix {
  prefix?: string;
  suffix?: string;
  strippedValue: number;
}

export function recognizePrefixSuffix(
  value: string | number
): RecognizedPrefixSuffix {
  'worklet';
  if (typeof value === 'string') {
    const match = value.match(
      /([A-Za-z]*)(-?\d*\.?\d*)([eE][-+]?[0-9]+)?([A-Za-z%]*)/
    );
    if (!match) {
      throw new Error("[Reanimated] Couldn't parse animation value.");
    }
    const prefix = match[1];
    const suffix = match[4];
    // number with scientific notation
    const number = match[2] + (match[3] ?? '');
    return { prefix, suffix, strippedValue: parseFloat(number) };
  } else {
    return { strippedValue: value };
  }
}

/**
 * Returns whether the motion should be reduced for a specified config. By
 * default returns the system setting.
 */
const isReduceMotionOnUI = ReducedMotionManager.uiValue;
export function getReduceMotionFromConfig(config?: ReduceMotion) {
  'worklet';
  return !config || config === ReduceMotion.System
    ? isReduceMotionOnUI.value
    : config === ReduceMotion.Always;
}

/**
 * Returns the value that should be assigned to `animation.reduceMotion` for a
 * given config. If the config is not defined, `undefined` is returned.
 */
export function getReduceMotionForAnimation(config?: ReduceMotion) {
  'worklet';
  // if the config is not defined, we want `reduceMotion` to be undefined,
  // so the parent animation knows if it should overwrite it
  if (!config) {
    return undefined;
  }

  return getReduceMotionFromConfig(config);
}

export function applyUserConfig<TConfig extends object>(
  config: TConfig,
  userConfig?: ConfigInput<TConfig>
): TConfig {
  'worklet';
  if (!userConfig) {
    return config;
  }

  const keys = Object.keys(userConfig) as (keyof TConfig)[];
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    const value = userConfig[key];
    if (value !== undefined) {
      config[key] = value;
    }
  }
  return config;
}

function makeUnitsAnimation(
  baseOnStart: Animation<AnimationObject>['onStart'],
  baseOnFrame: Animation<AnimationObject>['onFrame']
) {
  'worklet';
  const prefNumberSuffOnStart = (
    animation: Animation<AnimationObject>,
    value: string | number,
    timestamp: number,
    previousAnimation: Animation<AnimationObject>
  ) => {
    // recognize prefix, suffix, and updates stripped value on animation start
    const { prefix, suffix, strippedValue } = recognizePrefixSuffix(value);
    animation.__prefix = prefix;
    animation.__suffix = suffix;
    animation.strippedCurrent = strippedValue;
    const { strippedValue: strippedToValue } = recognizePrefixSuffix(
      animation.toValue as string | number
    );
    animation.current = strippedValue;
    animation.startValue = strippedValue;
    animation.toValue = strippedToValue;
    if (previousAnimation && previousAnimation !== animation) {
      const {
        prefix: paPrefix,
        suffix: paSuffix,
        strippedValue: paStrippedValue,
      } = recognizePrefixSuffix(previousAnimation.current as string | number);
      previousAnimation.current = paStrippedValue;
      previousAnimation.__prefix = paPrefix;
      previousAnimation.__suffix = paSuffix;
    }

    baseOnStart(animation, strippedValue, timestamp, previousAnimation);

    animation.current =
      (animation.__prefix ?? '') +
      animation.current +
      (animation.__suffix ?? '');

    if (previousAnimation && previousAnimation !== animation) {
      previousAnimation.current =
        (previousAnimation.__prefix ?? '') +
        // FIXME
        // eslint-disable-next-line @typescript-eslint/restrict-plus-operands, @typescript-eslint/no-base-to-string
        previousAnimation.current +
        (previousAnimation.__suffix ?? '');
    }
  };
  const prefNumberSuffOnFrame = (
    animation: Animation<AnimationObject>,
    timestamp: number
  ) => {
    animation.current = animation.strippedCurrent;
    const res = baseOnFrame(animation, timestamp);
    animation.strippedCurrent = animation.current;
    animation.current =
      (animation.__prefix ?? '') +
      animation.current +
      (animation.__suffix ?? '');
    return res;
  };
  return { onStart: prefNumberSuffOnStart, onFrame: prefNumberSuffOnFrame };
}

function makeColorAnimation(
  animationCopy: AnimationObject | StyleLayoutAnimation
) {
  'worklet';
  const tab = ['R', 'G', 'B', 'A'];
  const colorOnStart = (
    animation: Animation<AnimationObject>,
    value: number,
    timestamp: Timestamp,
    previousAnimation: Animation<AnimationObject>
  ): void => {
    const RGBACurrent = toLinearSpace(convertToRGBA(animation.current));
    const RGBAValue = toLinearSpace(convertToRGBA(value));
    const RGBAToValue = animation.toValue
      ? toLinearSpace(convertToRGBA(animation.toValue))
      : undefined;
    const res: Array<number> = [];
    tab.forEach((i, index) => {
      animation[i] = { ...animationCopy };
      animation[i].current = RGBACurrent[index];
      animation[i].toValue = RGBAToValue ? RGBAToValue[index] : undefined;
      animation[i].onStart(
        animation[i],
        RGBAValue[index],
        timestamp,
        previousAnimation ? previousAnimation[i] : undefined
      );
      res.push(animation[i].current);
    });

    animation.unroundedCurrent = res;

    // We need to clamp the res values to make sure they are in the correct RGBA range
    clampRGBA(res as ParsedColorArray);

    animation.current = rgbaArrayToRGBAColor(
      toGammaSpace(res as ParsedColorArray)
    );
  };

  const colorOnFrame = (
    animation: Animation<AnimationObject>,
    timestamp: Timestamp
  ): boolean => {
    const res: Array<number> = [];
    let finished = true;
    // We must restore nonscale current to ever end the animation.
    animation.current = animation.nonscaledCurrent;
    tab.forEach((i) => {
      const result = animation[i].onFrame(animation[i], timestamp);
      // We really need to assign this value to result, instead of passing it directly - otherwise once "finished" is false, onFrame won't be called
      finished = finished && result;
      res.push(animation[i].current);
    });

    // We need to clamp the res values to make sure they are in the correct RGBA range
    clampRGBA(res as ParsedColorArray);
    animation.nonscaledCurrent = res;
    animation.current = rgbaArrayToRGBAColor(
      toGammaSpace(res as ParsedColorArray)
    );
    return finished;
  };
  return { onStart: colorOnStart, onFrame: colorOnFrame, tab };
}

function makeMatrixAnimation(
  animationCopy: AnimationObject | StyleLayoutAnimation
) {
  'worklet';
  const transformationMatrixOnStart = (
    animation: Animation<AnimationObject>,
    value: AffineMatrixFlat,
    timestamp: Timestamp,
    previousAnimation: Animation<AnimationObject>
  ): void => {
    const toValue = animation.toValue as AffineMatrixFlat;

    animation.matrixInterpolation = prepareMatrixInterpolation(value, toValue);

    // We create an animation copy to animate single value between 0 and 100
    // We set limits from 0 to 100 (instead of 0-1) to make spring look good
    // with default thresholds.

    animation[0] = { ...animationCopy };
    animation[0].current = 0;
    animation[0].toValue = 100;
    animation[0].onStart(
      animation[0],
      0,
      timestamp,
      previousAnimation ? previousAnimation[0] : undefined
    );

    animation.current = value;
  };

  const transformationMatrixOnFrame = (
    animation: Animation<AnimationObject>,
    timestamp: Timestamp
  ): boolean => {
    let finished = true;
    const result = animation[0].onFrame(animation[0], timestamp);
    // We really need to assign this value to result, instead of passing it directly - otherwise once "finished" is false, onFrame won't be called
    finished = finished && result;

    const progress = animation[0].current / 100;

    animation.current = interpolateMatrix(
      progress,
      animation.matrixInterpolation
    );

    return finished;
  };
  return {
    onStart: transformationMatrixOnStart,
    onFrame: transformationMatrixOnFrame,
  };
}

function makeArrayAnimation(
  animationCopy: AnimationObject | StyleLayoutAnimation
) {
  'worklet';
  const arrayOnStart = (
    animation: Animation<AnimationObject>,
    value: Array<number>,
    timestamp: Timestamp,
    previousAnimation: Animation<AnimationObject>
  ): void => {
    value.forEach((v, i) => {
      animation[i] = { ...animationCopy };
      animation[i].current = v;
      animation[i].toValue = (animation.toValue as Array<number>)[i];
      animation[i].onStart(
        animation[i],
        v,
        timestamp,
        previousAnimation ? previousAnimation[i] : undefined
      );
    });
    animation.current = [...value];
  };

  const arrayOnFrame = (
    animation: Animation<AnimationObject>,
    timestamp: Timestamp
  ): boolean => {
    let finished = true;
    (animation.current as Array<number>).forEach((_, i) => {
      const result = animation[i].onFrame(animation[i], timestamp);
      // We really need to assign this value to result, instead of passing it directly - otherwise once "finished" is false, onFrame won't be called
      finished = finished && result;
      (animation.current as Array<number>)[i] = animation[i].current;
    });

    return finished;
  };
  return { onStart: arrayOnStart, onFrame: arrayOnFrame };
}

function makeObjectAnimation(
  animationCopy: AnimationObject | StyleLayoutAnimation
) {
  'worklet';
  const objectOnStart = (
    animation: Animation<AnimationObject>,
    value: AnimatableValueObject,
    timestamp: Timestamp,
    previousAnimation: Animation<AnimationObject>
  ): void => {
    for (const key in value) {
      animation[key] = { ...animationCopy };
      animation[key].onStart = animation.onStart;
      animation[key].setStartTime = animation.setStartTime;

      animation[key].current = value[key];
      animation[key].toValue = (animation.toValue as AnimatableValueObject)[
        key
      ];
      animation[key].onStart(
        animation[key],
        value[key],
        timestamp,
        previousAnimation ? previousAnimation[key] : undefined
      );
    }
    animation.current = value;
  };

  const objectOnFrame = (
    animation: Animation<AnimationObject>,
    timestamp: Timestamp
  ): boolean => {
    let finished = true;
    const newObject: AnimatableValueObject = {};
    for (const key in animation.current as AnimatableValueObject) {
      const result = animation[key].onFrame(animation[key], timestamp);
      // We really need to assign this value to result, instead of passing it directly - otherwise once "finished" is false, onFrame won't be called
      finished = finished && result;
      newObject[key] = animation[key].current;
    }
    animation.current = newObject;
    return finished;
  };
  return { onStart: objectOnStart, onFrame: objectOnFrame };
}

export function decorateAnimation<
  T extends AnimationObject | StyleLayoutAnimation,
>(animation: T): void {
  'worklet';
  const baseOnStart = (animation as Animation<AnimationObject>).onStart;
  const baseOnFrame = (animation as Animation<AnimationObject>).onFrame;
  const baseSetStartTime = (animation as Animation<AnimationObject>)
    .setStartTime;

  if ((animation as HigherOrderAnimation).isHigherOrder) {
    animation.onStart = (
      animation: Animation<AnimationObject>,
      value: number,
      timestamp: Timestamp,
      previousAnimation: Animation<AnimationObject>
    ) => {
      if (animation.reduceMotion === undefined) {
        animation.reduceMotion = getReduceMotionFromConfig();
      }
      return baseOnStart(animation, value, timestamp, previousAnimation);
    };
    return;
  }

  const animationCopy = { ...animation };
  delete animationCopy.callback;

  let unitsAnimation: ReturnType<typeof makeUnitsAnimation> | undefined;
  let colorAnimation: ReturnType<typeof makeColorAnimation> | undefined;
  let matrixAnimation: ReturnType<typeof makeMatrixAnimation> | undefined;
  let arrayAnimation: ReturnType<typeof makeArrayAnimation> | undefined;
  let objectAnimation: ReturnType<typeof makeObjectAnimation> | undefined;

  animation.onStart = (
    animation: Animation<AnimationObject>,
    value: number,
    timestamp: Timestamp,
    previousAnimation: Animation<AnimationObject>
  ) => {
    animation.__startTimestamp = timestamp;
    if (animation.reduceMotion === undefined) {
      animation.reduceMotion = getReduceMotionFromConfig();
    }
    if (animation.reduceMotion) {
      if (animation.toValue !== undefined) {
        animation.current = animation.toValue;
      } else {
        // if there is no `toValue`, then the base function is responsible for setting the current value
        baseOnStart(animation, value, timestamp, previousAnimation);
      }
      animation.startTime = 0;
      animation.onFrame = () => true;
      return;
    }
    if (typeof value === 'string') {
      const color = normalizeColor(value);
      if (color !== null) {
        colorAnimation ??= makeColorAnimation(animationCopy);
        colorAnimation.onStart(animation, color, timestamp, previousAnimation);
        animation.onFrame = colorAnimation.onFrame;
      } else {
        unitsAnimation ??= makeUnitsAnimation(baseOnStart, baseOnFrame);
        unitsAnimation.onStart(animation, value, timestamp, previousAnimation);
        animation.onFrame = unitsAnimation.onFrame;
      }
    } else if (Array.isArray(value)) {
      if (isAffineMatrixFlat(value)) {
        matrixAnimation ??= makeMatrixAnimation(animationCopy);
        matrixAnimation.onStart(animation, value, timestamp, previousAnimation);
        animation.onFrame = matrixAnimation.onFrame;
      } else {
        arrayAnimation ??= makeArrayAnimation(animationCopy);
        arrayAnimation.onStart(animation, value, timestamp, previousAnimation);
        animation.onFrame = arrayAnimation.onFrame;
      }
    } else if (typeof value === 'object' && value !== null) {
      objectAnimation ??= makeObjectAnimation(animationCopy);
      objectAnimation.onStart(animation, value, timestamp, previousAnimation);
      animation.onFrame = objectAnimation.onFrame;
    } else {
      animation.onFrame = baseOnFrame;
      baseOnStart(animation, value, timestamp, previousAnimation);
    }
  };

  if (!baseSetStartTime) {
    // An animation that can't move its own start runs behind the clock instead.
    animation.setStartTime = (
      animation: Animation<AnimationObject>,
      timestamp: Timestamp
    ) => {
      const lag = timestamp - animation.__startTimestamp!;
      animation.__startTimestamp = timestamp;
      const { onFrame } = animation;
      animation.onFrame = (animation, now) => onFrame(animation, now - lag);
    };
    return;
  }
  animation.setStartTime = (
    animation: Animation<AnimationObject>,
    timestamp: Timestamp
  ) => {
    if (animation.reduceMotion) {
      return;
    }
    const { onFrame } = animation;
    if (colorAnimation && onFrame === colorAnimation.onFrame) {
      colorAnimation.tab.forEach((i) =>
        animation[i].setStartTime(animation[i], timestamp)
      );
    } else if (matrixAnimation && onFrame === matrixAnimation.onFrame) {
      animation[0].setStartTime(animation[0], timestamp);
    } else if (arrayAnimation && onFrame === arrayAnimation.onFrame) {
      (animation.current as Array<number>).forEach((_, i) =>
        animation[i].setStartTime(animation[i], timestamp)
      );
    } else if (objectAnimation && onFrame === objectAnimation.onFrame) {
      for (const key in animation.current as AnimatableValueObject) {
        animation[key].setStartTime(animation[key], timestamp);
      }
    } else {
      baseSetStartTime(animation, timestamp);
    }
  };
}

export type AnimationToDecoration<
  T extends AnimationObject | StyleLayoutAnimation,
  U extends AnimationObject | StyleLayoutAnimation,
> = T extends StyleLayoutAnimation
  ? Record<string, unknown>
  : U | (() => U) | AnimatableValue;
