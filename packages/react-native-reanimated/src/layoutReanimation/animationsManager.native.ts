'use strict';

import type { ShareableHost } from 'react-native-worklets';
import { runOnUISync } from 'react-native-worklets';

import { cancelAnimation, withStyleAnimation } from '../animation';
import type { MovableStyleLayoutAnimation } from '../animation/styleAnimation';
import { isValidLayoutAnimationProp } from '../animation/util';
import { logger } from '../common';
import type {
  LayoutAnimation,
  LayoutAnimationsManager,
  LayoutAnimationValues,
  Mutable,
  SharedValue,
  Timestamp,
} from '../commonTypes';
import { LayoutAnimationType } from '../commonTypes';
import { getStaticFeatureFlag } from '../featureFlags';
import { mutableHostDecorator } from '../mutablesCommon';

const TAG_OFFSET = 1e9;
// Android moves the start of an animator whose first frame is two frames
// (at 60 Hz) late.
const MIN_BLOCKED_TIME = 33;

type LayoutAnimationStart = {
  timestamp: Timestamp;
  unscaledTime: number;
  /** `null` when the first frame is on time. */
  restartTimestamp?: Timestamp | null;
};

// The start can run in a mount that blocks the main thread for longer than
// the animation. Its first frame can carry a timestamp from before the block,
// so the block is measured on the clock. Slow animations scale the clock of
// `_getAnimationTimestamp`, but not the clock of `performance.now`.
function startAtLateFirstFrame(
  animation: MovableStyleLayoutAnimation,
  start: LayoutAnimationStart
) {
  'worklet';
  const { onFrame, setStartTime } = animation;
  animation.onFrame = (self, timestamp) => {
    self.onFrame = onFrame;
    if (start.restartTimestamp === undefined) {
      const isLate = performance.now() - start.unscaledTime >= MIN_BLOCKED_TIME;
      start.restartTimestamp = isLate ? global._getAnimationTimestamp() : null;
    }
    if (start.restartTimestamp === null) {
      return onFrame(self, timestamp);
    }
    setStartTime(self, start.restartTimestamp);
    return onFrame(self, start.restartTimestamp);
  };
}

function makeMutableUI<TValue>(initial: TValue): Mutable<TValue> {
  'worklet';
  return mutableHostDecorator({
    value: initial,
  } as ShareableHost<TValue> & Mutable<TValue>);
}

const USE_ANIMATION_BACKEND = getStaticFeatureFlag('USE_ANIMATION_BACKEND');

function startObservingProgress(
  tag: number,
  sharedValue: SharedValue<Record<string, unknown>>,
  scheduleFlush: () => void
): void {
  'worklet';
  sharedValue.addListener(tag + TAG_OFFSET, () => {
    global._notifyAboutProgress(tag, sharedValue.value);
    scheduleFlush();
  });
}

function removeProgressListener(
  tag: number,
  sharedValue: SharedValue<number>
): void {
  'worklet';
  sharedValue.removeListener(tag + TAG_OFFSET);
}

function stopObservingProgress(
  tag: number,
  sharedValue: SharedValue<number>,
  scheduleFlush: () => void,
  removeView = false
): void {
  'worklet';
  removeProgressListener(tag, sharedValue);
  global._notifyAboutEnd(tag, removeView);
  scheduleFlush();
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

function createLayoutAnimationManager(): LayoutAnimationsManager {
  'worklet';
  const currentAnimationForTag = new Map();
  const mutableValuesForTag = new Map();

  // Layout animation starts are scheduled separately on the UI runtime. With
  // a large number of views, sampling the clock for every start noticeably
  // staggers animations which belong to the same frame. Cache the first start
  // timestamp until the frame finalizers run so the whole batch shares one
  // timeline.
  let layoutAnimationStart: LayoutAnimationStart | undefined;
  const getLayoutAnimationStart = () => {
    if (layoutAnimationStart === undefined) {
      layoutAnimationStart = {
        timestamp: global._getAnimationTimestamp(),
        unscaledTime: performance.now(),
      };
      globalThis.requestAnimationFrameFinalizer(() => {
        layoutAnimationStart = undefined;
      });
    }
    return layoutAnimationStart;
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
    value.removeListener(tag + TAG_OFFSET);
    try {
      cancelAnimation(value);
    } finally {
      currentAnimationForTag.delete(tag);
      mutableValuesForTag.delete(tag);
    }
  };

  return {
    start(
      tag: number,
      type: LayoutAnimationType,
      /**
       * CreateLayoutAnimationManager creates an animation manager for Layout
       * animations.
       */
      yogaValues: Partial<LayoutAnimationValues>,
      config: (arg: Partial<LayoutAnimationValues>) => LayoutAnimation
    ) {
      try {
        const style = config(yogaValues);
        if (__DEV__ && type !== LayoutAnimationType.SHARED_ELEMENT_TRANSITION) {
          warnAboutUnsupportedProps(style.animations);
        }
        let currentAnimation = style.animations;

        // When layout animation is requested, but a previous one is still running, we merge
        // new layout animation targets into the ongoing animation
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
          value = makeMutableUI(style.initialValues);
          mutableValuesForTag.set(tag, value);
        } else {
          removeProgressListener(tag, value);
          value._value = style.initialValues;
        }

        const animation = withStyleAnimation(
          currentAnimation,
          (finished) => {
            if (finished) {
              currentAnimationForTag.delete(tag);
              mutableValuesForTag.delete(tag);
              const shouldRemoveView = type === LayoutAnimationType.EXITING;
              stopObservingProgress(
                tag,
                value,
                scheduleFlush,
                shouldRemoveView
              );
            }
            if (style.callback) {
              style.callback(finished);
            }
          },
          type === LayoutAnimationType.EXITING
        );

        startObservingProgress(tag, value, scheduleFlush);
        const previousFrameTimestamp = global.__frameTimestamp;
        // A start inside a frame does not run in a mount.
        const start =
          previousFrameTimestamp === undefined
            ? getLayoutAnimationStart()
            : undefined;
        global.__frameTimestamp ??= start?.timestamp;
        try {
          value.value = animation;
        } finally {
          global.__frameTimestamp = previousFrameTimestamp;
        }
        if (start) {
          startAtLateFirstFrame(animation, start);
        }
      } catch (error) {
        try {
          stop(tag);
        } catch {
          throw error;
        }
        throw error;
      }
    },
    stop,
  };
}

let isLayoutAnimationsManagerInitialized = false;

export function initializeLayoutAnimationsManager() {
  if (isLayoutAnimationsManagerInitialized) {
    return;
  }
  runOnUISync(() => {
    'worklet';
    global.LayoutAnimationsManager = createLayoutAnimationManager();
  });
  isLayoutAnimationsManagerInitialized = true;
}
