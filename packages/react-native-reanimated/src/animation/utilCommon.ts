/* eslint-disable @typescript-eslint/no-shadow */
'use strict';
import type { ParsedColorArray } from '../Colors';
import {
  clampRGBA,
  convertToRGBA,
  isColor,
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
import {
  initAndSetStartTime,
  initAnimation,
  startAnimation,
} from './lifecycle';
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

export function safeMergeConfigs<TConfig extends object>(
  defaults: TConfig,
  userConfig?: ConfigInput<TConfig>
): TConfig {
  'worklet';
  if (!userConfig) {
    return defaults;
  }

  const merged = { ...defaults };
  const keys = Object.keys(userConfig) as (keyof TConfig)[];
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    const value = userConfig[key];
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return merged;
}

export function decorateAnimation<
  T extends AnimationObject | StyleLayoutAnimation,
>(animation: T): void {
  'worklet';
  const baseOnInit = (animation as Animation<AnimationObject>).onInit;
  const baseSetStartTime = (animation as Animation<AnimationObject>)
    .setStartTime;
  const baseOnStart = (animation as Animation<AnimationObject>).onStart;
  const baseOnFrame = (animation as Animation<AnimationObject>).onFrame;

  if ((animation as HigherOrderAnimation).isHigherOrder) {
    if (baseOnInit && baseSetStartTime) {
      animation.onInit = (
        animation: Animation<AnimationObject>,
        value: number,
        previousAnimation: Animation<AnimationObject>
      ) => {
        if (animation.reduceMotion === undefined) {
          animation.reduceMotion = getReduceMotionFromConfig();
        }
        baseOnInit(animation, value, previousAnimation);
      };
      return;
    }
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

  const animationCopy = Object.assign({}, animation);
  delete animationCopy.callback;

  type InitAnimation = (
    animation: Animation<AnimationObject>,
    value: AnimatableValue,
    previousAnimation: Animation<AnimationObject>
  ) => void;

  const prefNumberSuffOnInit = (
    animation: Animation<AnimationObject>,
    value: string | number,
    previousAnimation: Animation<AnimationObject>,
    initBase: InitAnimation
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

    initBase(animation, strippedValue, previousAnimation);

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

  const tab = ['R', 'G', 'B', 'A'];
  const colorOnInit = (
    animation: Animation<AnimationObject>,
    value: string | number,
    previousAnimation: Animation<AnimationObject>,
    initPart: InitAnimation
  ): void => {
    let RGBAValue: ParsedColorArray;
    let RGBACurrent: ParsedColorArray;
    let RGBAToValue: ParsedColorArray;
    const res: Array<number> = [];
    if (isColor(value)) {
      RGBACurrent = toLinearSpace(convertToRGBA(animation.current));
      RGBAValue = toLinearSpace(convertToRGBA(value));
      if (animation.toValue) {
        RGBAToValue = toLinearSpace(convertToRGBA(animation.toValue));
      }
    }
    tab.forEach((i, index) => {
      animation[i] = Object.assign({}, animationCopy);
      animation[i].current = RGBACurrent[index];
      animation[i].toValue = RGBAToValue ? RGBAToValue[index] : undefined;
      initPart(
        animation[i],
        RGBAValue[index],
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

  const transformationMatrixOnInit = (
    animation: Animation<AnimationObject>,
    value: AffineMatrixFlat,
    previousAnimation: Animation<AnimationObject>,
    initPart: InitAnimation
  ): void => {
    const toValue = animation.toValue as AffineMatrixFlat;

    animation.matrixInterpolation = prepareMatrixInterpolation(value, toValue);

    // We create an animation copy to animate single value between 0 and 100
    // We set limits from 0 to 100 (instead of 0-1) to make spring look good
    // with default thresholds.

    animation[0] = Object.assign({}, animationCopy);
    animation[0].current = 0;
    animation[0].toValue = 100;
    initPart(
      animation[0],
      0,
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

  const arrayOnInit = (
    animation: Animation<AnimationObject>,
    value: Array<number>,
    previousAnimation: Animation<AnimationObject>,
    initPart: InitAnimation
  ): void => {
    value.forEach((v, i) => {
      animation[i] = Object.assign({}, animationCopy);
      animation[i].current = v;
      animation[i].toValue = (animation.toValue as Array<number>)[i];
      initPart(
        animation[i],
        v,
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

  const objectOnInit = (
    animation: Animation<AnimationObject>,
    value: AnimatableValueObject,
    previousAnimation: Animation<AnimationObject>,
    initPart: InitAnimation
  ): void => {
    for (const key in value) {
      animation[key] = Object.assign({}, animationCopy);
      animation[key].onInit = animation.onInit;
      animation[key].setStartTime = animation.setStartTime;
      animation[key].onStart = animation.onStart;

      animation[key].current = value[key];
      animation[key].toValue = (animation.toValue as AnimatableValueObject)[
        key
      ];
      initPart(
        animation[key],
        value[key],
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

  // `initBase` and `initPart` prepare the base animation and the animations
  // made for each part of the value.
  const initValue = (
    animation: Animation<AnimationObject>,
    value: AnimatableValue,
    previousAnimation: Animation<AnimationObject>,
    initBase: InitAnimation,
    initPart: InitAnimation
  ) => {
    if (animation.reduceMotion === undefined) {
      animation.reduceMotion = getReduceMotionFromConfig();
    }
    if (animation.reduceMotion) {
      if (animation.toValue !== undefined) {
        animation.current = animation.toValue;
      } else {
        // if there is no `toValue`, then the base function is responsible for setting the current value
        initBase(animation, value, previousAnimation);
      }
      animation.startTime = 0;
      animation.onFrame = () => true;
      return;
    }
    if (isColor(value)) {
      colorOnInit(animation, value, previousAnimation, initPart);
      animation.onFrame = colorOnFrame;
      return;
    } else if (isAffineMatrixFlat(value)) {
      transformationMatrixOnInit(animation, value, previousAnimation, initPart);
      animation.onFrame = transformationMatrixOnFrame;
      return;
    } else if (Array.isArray(value)) {
      arrayOnInit(
        animation,
        value as Array<number>,
        previousAnimation,
        initPart
      );
      animation.onFrame = arrayOnFrame;
      return;
    } else if (typeof value === 'string') {
      prefNumberSuffOnInit(animation, value, previousAnimation, initBase);
      animation.onFrame = prefNumberSuffOnFrame;
      return;
    } else if (typeof value === 'object' && value !== null) {
      objectOnInit(animation, value, previousAnimation, initPart);
      animation.onFrame = objectOnFrame;
      return;
    }
    initBase(animation, value, previousAnimation);
  };

  if (!baseOnInit || !baseSetStartTime) {
    // The base animation prepares itself in `onStart`, so the whole value is
    // prepared when the start time is set.
    animation.onInit = (
      animation: Animation<AnimationObject>,
      value: AnimatableValue,
      previousAnimation: Animation<AnimationObject>
    ) => {
      animation.pendingStart = { value, previousAnimation };
    };
    animation.setStartTime = (
      animation: Animation<AnimationObject>,
      timestamp: Timestamp
    ) => {
      const { pendingStart } = animation;
      if (!pendingStart) {
        return;
      }
      animation.pendingStart = undefined;
      initValue(
        animation,
        pendingStart.value,
        pendingStart.previousAnimation,
        (animation, value, previousAnimation) =>
          baseOnStart(animation, value, timestamp, previousAnimation),
        (part, value, previousAnimation) =>
          part.onStart(part, value, timestamp, previousAnimation)
      );
    };
    animation.onStart = initAndSetStartTime;
    return;
  }

  animation.onInit = (
    animation: Animation<AnimationObject>,
    value: AnimatableValue,
    previousAnimation: Animation<AnimationObject>
  ) => {
    initValue(animation, value, previousAnimation, baseOnInit, initAnimation);
  };

  animation.setStartTime = (
    animation: Animation<AnimationObject>,
    timestamp: Timestamp
  ) => {
    if (animation.reduceMotion) {
      if (animation.toValue === undefined) {
        baseSetStartTime(animation, timestamp);
      }
      return;
    }
    const { onFrame } = animation;
    if (onFrame === colorOnFrame) {
      tab.forEach((i) => startAnimation(animation[i], timestamp));
    } else if (onFrame === transformationMatrixOnFrame) {
      startAnimation(animation[0], timestamp);
    } else if (onFrame === arrayOnFrame) {
      (animation.current as Array<number>).forEach((_, i) =>
        startAnimation(animation[i], timestamp)
      );
    } else if (onFrame === objectOnFrame) {
      for (const key in animation.current as AnimatableValueObject) {
        startAnimation(animation[key], timestamp);
      }
    } else {
      baseSetStartTime(animation, timestamp);
    }
  };
  animation.onStart = initAndSetStartTime;
}

export type AnimationToDecoration<
  T extends AnimationObject | StyleLayoutAnimation,
  U extends AnimationObject | StyleLayoutAnimation,
> = T extends StyleLayoutAnimation
  ? Record<string, unknown>
  : U | (() => U) | AnimatableValue;
