'use strict';

import type { ShareableHost } from 'react-native-worklets';
import { runOnUISync, scheduleOnRN } from 'react-native-worklets';

import { cancelAnimation, withStyleAnimation } from '../animation';
import type { EasingCurveFits } from '../animation/nativeEasingCurve';
import type { MovableStyleLayoutAnimation } from '../animation/styleAnimation';
import { isValidLayoutAnimationProp } from '../animation/util';
import { logger } from '../common';
import type {
  LayoutAnimation,
  LayoutAnimationBuildSummary,
  LayoutAnimationsManager,
  LayoutAnimationValues,
  LiveLayoutLeaf,
  NativeLayoutLimits,
  Mutable,
  SharedValue,
  Timestamp,
} from '../commonTypes';
import { LayoutAnimationType } from '../commonTypes';
import { getStaticFeatureFlag } from '../featureFlags';
import { mutableHostDecorator } from '../mutablesCommon';
import type { LiveLeafRelation, NativeLeaf } from './nativeLeaves';
import {
  advanceNativeLeaf,
  animatePlainLeaves,
  currentOfNativeLeaf,
  leverOf,
  relateToLiveLeaf,
  replayTimesOfLeaves,
  segmentCountOf,
  summarizeNativeLeaf,
} from './nativeLeaves';

const TAG_OFFSET = 1e9;
// Android moves the start of an animator whose first frame is two frames
// (at 60 Hz) late.
const MIN_BLOCKED_TIME = 33;

type LayoutAnimationStart = {
  timestamp: Timestamp;
  firstFrameTimestamp?: Timestamp;
};

// The start can run in a mount that blocks the main thread for longer than
// the animation. Its first frame can carry a timestamp from before the block,
// so the block is measured on the clock.
function startAtLateFirstFrame(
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

type LayoutAnimationBuild = {
  /** Absent when the builder threw `error`. */
  style?: LayoutAnimation;
  error?: unknown;
  originMs: number;
  mountStart?: LayoutAnimationStart | undefined;
  hasCallbackResult?: boolean;
};

function reportLayoutError(error: unknown) {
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

function callLayoutCallback(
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

function createLayoutAnimationManager(): LayoutAnimationsManager {
  'worklet';
  const currentAnimationForTag = new Map();
  const mutableValuesForTag = new Map();
  const builds = new Map<number, LayoutAnimationBuild>();
  const easingCurveFits: EasingCurveFits = new WeakMap();

  // Read the clock once for all layout starts before the next frame.
  let layoutAnimationStart: LayoutAnimationStart | undefined;
  const getLayoutAnimationStart = () => {
    if (layoutAnimationStart === undefined) {
      layoutAnimationStart = { timestamp: global._getAnimationTimestamp() };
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
    build(
      buildId: number,
      yogaValues: Partial<LayoutAnimationValues>,
      config: (arg: Partial<LayoutAnimationValues>) => LayoutAnimation,
      limits: NativeLayoutLimits,
      liveLeaves: LiveLayoutLeaf[]
    ): LayoutAnimationBuildSummary | undefined {
      const originMs = getStartTimestamp();
      let built: LayoutAnimation;
      try {
        built = config(yogaValues);
      } catch (error) {
        builds.set(buildId, { error, originMs });
        return undefined;
      }
      const animations: Record<string, unknown> = { ...built.animations };
      const style: LayoutAnimation = {
        initialValues: built.initialValues,
        animations,
        callback: (finished) => built.callback?.(finished),
      };
      builds.set(buildId, { style, originMs, mountStart: getMountStart() });
      const initialValues = (style.initialValues ?? {}) as Record<
        string,
        unknown
      >;
      const keys = Object.keys(animations);
      const { transform } = animations;
      const refusal: LayoutAnimationBuildSummary = {
        originMs,
        exceedsLimit: true,
        hasInitialOnlyKeys: false,
        needsFrameDriver: false,
        replacesLiveLeaf: false,
        leaves: [],
      };
      const hasTooManyLeaves =
        keys.length > limits.leaves ||
        (Array.isArray(transform) &&
          transform.length > limits.transformOperations);
      if (hasTooManyLeaves) {
        return refusal;
      }
      animatePlainLeaves(animations);
      const fitting = { fits: easingCurveFits, lever: leverOf(yogaValues) };
      const summaries = [];
      let segmentsLeft = limits.segments;
      for (const key of keys) {
        const summary = summarizeNativeLeaf(
          key,
          initialValues[key],
          animations[key],
          fitting,
          segmentsLeft
        );
        const segmentCount = summary.track ? segmentCountOf(summary.track) : 0;
        if (summary.exceedsSegmentBudget || segmentCount > segmentsLeft) {
          return refusal;
        }
        segmentsLeft -= segmentCount;
        summaries.push({ key, ...summary });
      }
      const relations: Record<string, LiveLeafRelation> = {};
      for (const liveLeaf of liveLeaves) {
        relations[liveLeaf.key] = relateToLiveLeaf(
          advanceLiveLeaf(liveLeaf, originMs),
          animations[liveLeaf.key] as NativeLeaf | undefined
        );
      }
      return {
        originMs,
        exceedsLimit: false,
        hasInitialOnlyKeys: Object.keys(initialValues).some(
          (key) => !(key in animations)
        ),
        needsFrameDriver: Object.values(relations).includes('frameDriver'),
        replacesLiveLeaf: liveLeaves.some(
          ({ key }) => key in animations && relations[key] !== 'continues'
        ),
        leaves: summaries.map((summary) => ({
          ...summary,
          continuesLiveLeaf: relations[summary.key] === 'continues',
        })),
      };
    },
    captureLiveLeaves(liveLeaves: LiveLayoutLeaf[]): Record<string, unknown> {
      const now = getStartTimestamp();
      const values: Record<string, unknown> = {};
      for (const liveLeaf of liveLeaves) {
        values[liveLeaf.key] = currentOfNativeLeaf(
          advanceLiveLeaf(liveLeaf, now)
        );
      }
      return values;
    },
    startBuilt(
      tag: number,
      type: LayoutAnimationType,
      buildId: number,
      liveLeaves: LiveLayoutLeaf[],
      isNativeHandover = false
    ): boolean {
      const build = builds.get(buildId)!;
      builds.delete(buildId);
      try {
        const mountStart = isNativeHandover
          ? undefined
          : mountStartOfNewBuild(tag, build, liveLeaves);
        if (liveLeaves.length > 0) {
          continueLiveLeaves(tag, liveLeaves, build.originMs);
        }
        if (!build.style) {
          return failStart(tag, build.error);
        }
        const animation = startStyle(tag, type, build.style, build.originMs);
        replayToStart(tag, build.style, build.originMs);
        showStart(tag, build.originMs);
        if (mountStart) {
          startAtLateFirstFrame(animation, mountStart);
        }
        return true;
      } catch (error) {
        return failStart(tag, error);
      }
    },
    finishBuilt(buildId: number, finished: boolean) {
      const build = builds.get(buildId);
      if (build && !build.hasCallbackResult) {
        build.hasCallbackResult = true;
        if (build.style) {
          callLayoutCallback(build.style, finished);
        }
      }
    },
    releaseBuilt(buildId: number) {
      builds.delete(buildId);
    },
    pendingBuildCount() {
      return builds.size;
    },
    stop,
  };

  /** Gives the leaf in the state that the frame driver gives it at `now`. */
  function advanceLiveLeaf(
    { buildId, key }: LiveLayoutLeaf,
    now: number
  ): NativeLeaf {
    const { style, originMs } = builds.get(buildId)!;
    const leaf = (style!.animations as Record<string, NativeLeaf>)[key];
    const initialValue = (style!.initialValues as Record<string, unknown>)[key];
    advanceNativeLeaf(leaf, initialValue, originMs, now);
    return leaf;
  }

  /**
   * Makes the live leaves the previous animation of the view, as if the frame
   * driver played them until now. Nothing runs them before the next start.
   */
  function continueLiveLeaves(
    tag: number,
    liveLeaves: LiveLayoutLeaf[],
    now: number
  ) {
    const animations: Record<string, NativeLeaf> = {};
    const values: Record<string, unknown> = {};
    for (const liveLeaf of liveLeaves) {
      const leaf = advanceLiveLeaf(liveLeaf, now);
      animations[liveLeaf.key] = leaf;
      values[liveLeaf.key] = currentOfNativeLeaf(leaf);
    }
    const value = makeMutableUI(values);
    value._animation = withStyleAnimation(animations, callLayoutCallback);
    currentAnimationForTag.set(tag, animations);
    mutableValuesForTag.set(tag, value);
  }

  /**
   * A start after the origin of its build gets the frames that the frame driver
   * needs to reach the start on the timeline of the build: a delay starts its
   * animation in the frame of its end, and a spring moves no more than 64 ms in
   * one frame.
   */
  function replayToStart(
    tag: number,
    style: LayoutAnimation,
    originMs: number
  ) {
    const animation = mutableValuesForTag.get(tag)?._animation;
    if (!animation) {
      return;
    }
    const leaves = Object.values(style.animations) as NativeLeaf[];
    for (const replayTime of replayTimesOfLeaves(
      leaves,
      originMs,
      getStartTimestamp()
    )) {
      animation.onFrame(animation, replayTime);
    }
  }

  /**
   * The first frame of a start shows the origin of its build. A start after
   * that origin shows its own time.
   */
  function showStart(tag: number, originMs: number) {
    const value = mutableValuesForTag.get(tag);
    const animation = value?._animation;
    const now = getStartTimestamp();
    if (!value || !animation || now <= originMs) {
      return;
    }
    animation.onFrame(animation, now);
    value._value = animation.current;
  }

  function mountStartOfNewBuild(
    tag: number,
    { mountStart }: LayoutAnimationBuild,
    liveLeaves: LiveLayoutLeaf[]
  ): LayoutAnimationStart | undefined {
    if (liveLeaves.length > 0 || mutableValuesForTag.has(tag)) {
      return undefined;
    }
    return mountStart === getMountStart() ? mountStart : undefined;
  }

  function getMountStart(): LayoutAnimationStart | undefined {
    return global.__frameTimestamp === undefined
      ? layoutAnimationStart
      : undefined;
  }

  function getStartTimestamp(): number {
    return global.__frameTimestamp ?? getLayoutAnimationStart().timestamp;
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
      value = makeMutableUI(style.initialValues);
      mutableValuesForTag.set(tag, value);
    } else {
      removeProgressListener(tag, value);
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
          stopObservingProgress(tag, value, scheduleFlush, shouldRemoveView);
        }
        callLayoutCallback(style, finished);
      },
      type === LayoutAnimationType.EXITING
    );

    startObservingProgress(tag, value, scheduleFlush);
    const previousFrameTimestamp = global.__frameTimestamp;
    global.__frameTimestamp = startTimestamp;
    try {
      value.value = animation;
    } finally {
      global.__frameTimestamp = previousFrameTimestamp;
    }
    return animation;
  }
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
