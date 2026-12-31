'use strict';

import { runOnUISync } from 'react-native-worklets';

import { withStyleAnimation } from '../animation';
import type { MovableStyleLayoutAnimation } from '../animation/styleAnimation';
import { isValidLayoutAnimationProp } from '../animation/util';
import { IS_ANDROID, logger } from '../common';
import type {
  LayoutAnimation,
  LayoutAnimationsManager,
  LayoutAnimationValues,
  NativeLayoutBuilds,
  Timestamp,
} from '../commonTypes';
import { LayoutAnimationType } from '../commonTypes';
import { getStaticFeatureFlag } from '../featureFlags';
import { valueSetter } from '../valueSetter';
import type {
  LayoutAnimationStart,
  LayoutAnimationValue,
  LayoutBatch,
} from './layoutAnimationStarts';
import {
  callLayoutCallback,
  makeLayoutAnimationValue,
  reportLayoutError,
  startAtLateFirstFrame,
} from './layoutAnimationStarts';
import type { LayoutFrameDriver } from './nativeLayoutBuilds';
import { createNativeLayoutBuilds } from './nativeLayoutBuilds';

const USE_ANIMATION_BACKEND = getStaticFeatureFlag('USE_ANIMATION_BACKEND');
const PLAYS_NATIVE_LAYOUT_ANIMATIONS = getStaticFeatureFlag(
  IS_ANDROID
    ? 'ANDROID_NATIVE_LAYOUT_ANIMATIONS'
    : 'IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION'
);

function startObservingProgress(
  tag: number,
  state: LayoutAnimationValue<Record<string, unknown>>,
  scheduleFlush: () => void
): void {
  'worklet';
  state.onChange = (current) => {
    global._notifyAboutProgress(tag, current);
    scheduleFlush();
  };
}

function warnAboutUnsupportedProps(animations: Record<string, unknown>) {
  'worklet';
  for (const propName in animations) {
    if (!isValidLayoutAnimationProp(propName.trim())) {
      logger.warn(
        `'${propName}' property is not officially supported for layout animations. It may not work as expected.`
      );
    }
  }
}

function createLayoutAnimationManager(
  createNativeBuilds:
    | ((driver: LayoutFrameDriver) => NativeLayoutBuilds)
    | undefined
): LayoutAnimationsManager {
  'worklet';
  const currentAnimationForTag = new Map();
  const mutableValuesForTag = new Map();

  // Read the clock once for all layout starts before the next frame.
  let layoutAnimationStart: LayoutAnimationStart | undefined;
  let frameBatch: LayoutBatch | undefined;
  const getLayoutAnimationStart = () => {
    if (layoutAnimationStart === undefined) {
      layoutAnimationStart = { timestamp: global._getAnimationTimestamp() };
      frameBatch = undefined;
      // Worklets can defer a finalizer after an error. Frame callbacks still run.
      const requestReset =
        global._getNativeLayoutFrameLag === undefined
          ? globalThis.requestAnimationFrameFinalizer
          : globalThis.requestAnimationFrame;
      requestReset(() => {
        layoutAnimationStart = undefined;
      });
    }
    return layoutAnimationStart;
  };

  const getFrameBatch = (timestamp: Timestamp) => {
    if (frameBatch?.timestamp !== timestamp) {
      frameBatch = { timestamp };
    }
    return frameBatch;
  };

  // `startStyle` replaces `__frameTimestamp` while it starts an animation.
  let startCaller: { frameTimestamp: Timestamp | undefined } | undefined;

  // A start can stop the tracks that supply the lag for this batch.
  const getNativeFrameLag = () => {
    if (global._getNativeLayoutFrameLag === undefined) {
      return 0;
    }
    const frameTimestamp = startCaller
      ? startCaller.frameTimestamp
      : global.__frameTimestamp;
    const batch =
      frameTimestamp === undefined
        ? getLayoutAnimationStart()
        : getFrameBatch(frameTimestamp);
    batch.nativeFrameLagMs ??= global._getNativeLayoutFrameLag();
    return batch.nativeFrameLagMs;
  };

  // Flush layout-animation progress once per frame via the frame finalizer
  // (after all `requestAnimationFrame` callbacks), reusing the same
  // `_maybeFlushUIUpdatesQueue` path as animated-prop updates.
  // The mapper run is requested on demand, so its finalizer can sit before or
  // after this one. Running the mappers here first lets a mapper-driven
  // animation in the same frame flush together with the layout-animation
  // updates, so the mapper finalizer that follows is a no-op.
  // The backend drives its own flush from `runGrandCallback`, so this is non-backend only.
  let flushRequested = false;
  const scheduleFlush = () => {
    if (USE_ANIMATION_BACKEND || flushRequested) {
      return;
    }
    flushRequested = true;
    globalThis.requestAnimationFrameFinalizer(() => {
      flushRequested = false;
      global.__mapperRun?.();
      global._maybeFlushUIUpdatesQueue();
    });
  };

  const stop = (tag: number) => {
    const value = mutableValuesForTag.get(tag);
    if (!value) {
      return;
    }
    // native already made its cleanup, so we just do cleanup here on JS side
    value.onChange = undefined;
    try {
      valueSetter(value, value.value);
    } catch (error) {
      reportLayoutError(error);
    } finally {
      currentAnimationForTag.delete(tag);
      mutableValuesForTag.delete(tag);
    }
  };

  return {
    start(
      tag: number,
      type: LayoutAnimationType,
      yogaValues: Partial<LayoutAnimationValues>,
      config: (arg: Partial<LayoutAnimationValues>) => LayoutAnimation
    ) {
      try {
        const timestamp = getStartTimestamp();
        const mountStart = getMountStart();
        const animation = startStyle(tag, type, config(yogaValues), timestamp);
        if (mountStart) {
          startAtLateFirstFrame(animation, mountStart);
        }
        return true;
      } catch (error) {
        return failStart(tag, error);
      }
    },
    stop,
    ...createNativeBuilds?.({
      currentAnimationForTag,
      mutableValuesForTag,
      getMountStart,
      getStartTimestamp,
      getNativeFrameLag,
      startStyle,
      failStart,
    }),
  };

  function getMountStart(): LayoutAnimationStart | undefined {
    return global.__frameTimestamp === undefined
      ? layoutAnimationStart
      : undefined;
  }

  function getStartTimestamp(): number {
    return (
      global.__frameTimestamp ??
      getLayoutAnimationStart().timestamp - getNativeFrameLag()
    );
  }

  function failStart(tag: number, error: unknown) {
    reportLayoutError(error);
    stop(tag);
    return false;
  }

  function startStyle(
    tag: number,
    type: LayoutAnimationType,
    style: LayoutAnimation,
    startTimestamp: number
  ): MovableStyleLayoutAnimation {
    if (__DEV__ && type !== LayoutAnimationType.SHARED_ELEMENT_TRANSITION) {
      warnAboutUnsupportedProps(style.animations);
    }
    let currentAnimation = style.animations;

    const previousAnimation = currentAnimationForTag.get(tag);
    if (
      previousAnimation &&
      type !== LayoutAnimationType.SHARED_ELEMENT_TRANSITION
    ) {
      currentAnimation = { ...previousAnimation, ...style.animations };
    }
    currentAnimationForTag.set(tag, currentAnimation);

    let value = mutableValuesForTag.get(tag);
    if (value === undefined) {
      value = makeLayoutAnimationValue(style.initialValues);
      mutableValuesForTag.set(tag, value);
    } else {
      value.onChange = undefined;
      value._value = style.initialValues;
    }

    const animation = withStyleAnimation(
      currentAnimation,
      callLayoutCallback,
      (finished) => {
        if (finished) {
          currentAnimationForTag.delete(tag);
          mutableValuesForTag.delete(tag);
          const shouldRemoveView = type === LayoutAnimationType.EXITING;
          value.onChange = undefined;
          global._notifyAboutEnd(tag, shouldRemoveView);
          scheduleFlush();
        }
        if (style.callback) {
          callLayoutCallback(style, finished);
        }
      },
      type === LayoutAnimationType.EXITING
    );

    startObservingProgress(tag, value, scheduleFlush);
    const previousFrameTimestamp = global.__frameTimestamp;
    const previousStartCaller = startCaller;
    if (global._getNativeLayoutFrameLag !== undefined) {
      startCaller ??= { frameTimestamp: previousFrameTimestamp };
    }
    global.__frameTimestamp = startTimestamp;
    try {
      valueSetter(value, animation);
    } finally {
      global.__frameTimestamp = previousFrameTimestamp;
      startCaller = previousStartCaller;
    }
    return animation;
  }
}

let isLayoutAnimationsManagerInitialized = false;

export function initializeLayoutAnimationsManager() {
  if (isLayoutAnimationsManagerInitialized) {
    return;
  }
  // The worklet takes the native builds in its closure only when a flag needs them.
  const createNativeBuilds = PLAYS_NATIVE_LAYOUT_ANIMATIONS
    ? createNativeLayoutBuilds
    : undefined;
  runOnUISync(() => {
    'worklet';
    global.LayoutAnimationsManager =
      createLayoutAnimationManager(createNativeBuilds);
  });
  isLayoutAnimationsManagerInitialized = true;
}
