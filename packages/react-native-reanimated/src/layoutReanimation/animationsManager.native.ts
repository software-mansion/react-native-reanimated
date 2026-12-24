'use strict';

import type { ShareableHost } from 'react-native-worklets';
import { runOnUISync, scheduleOnRN } from 'react-native-worklets';

import { cancelAnimation, withStyleAnimation } from '../animation';
import type { EasingCurveFits } from '../animation/nativeEasingCurve';
import type { MovableStyleLayoutAnimation } from '../animation/styleAnimation';
import { isValidLayoutAnimationProp } from '../animation/util';
import { logger } from '../common';
import type {
  AnimationObject,
  LayoutAnimation,
  LayoutAnimationBuildSummary,
  LayoutAnimationsManager,
  LayoutAnimationValues,
  LiveLayoutLeaf,
  NativeLayoutLimits,
  NativeLayoutPlatformRules,
  NativeLeafTrack,
  NestedObjectValues,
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
  hasMovingNonPlanarTransform,
  isTimingWithDuration,
  leverOf,
  relateToLiveLeaf,
  REPLACEMENT_LEAD_SEGMENT_COUNT,
  replayTimesOf,
  segmentCountOf,
  summarizeNativeLeaf,
  withReplacementLead,
} from './nativeLeaves';

const TAG_OFFSET = 1e9;
// Android moves the start of an animator whose first frame is two frames
// (at 60 Hz) late.
const MIN_BLOCKED_TIME = 33;

type LayoutBatch = {
  timestamp: Timestamp;
  nativeFrameLagMs?: number;
};

type LayoutAnimationStart = LayoutBatch & {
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
  /**
   * The start of each leaf that starts at the captured value of the leaf that
   * it replaces: the replaced value at a later time (`replacementLeadMsOf`).
   */
  starts?: Record<string, { value: number; originMs: number }>;
  hasCallbackResult?: boolean;
};

/** A builder can change the initial values that it returned before. */
function snapshotInitialValues(
  initialValues: LayoutAnimation['initialValues']
): Record<string, unknown> {
  'worklet';
  const snapshot: Record<string, unknown> = { ...initialValues };
  const { transform } = snapshot;
  if (Array.isArray(transform)) {
    snapshot.transform = transform.map((operation) => ({ ...operation }));
  }
  return snapshot;
}

/**
 * An estimate, from 60 fps videos of an iPhone: the screen shows the first
 * frame of a new native track this many refreshes after the refresh at or after
 * its command.
 */
const REPLACEMENT_LEAD_REFRESHES = 1;

/**
 * The proxy gives the builder the captured frame values as 32-bit floats
 * (`viewWithLiveLeafValues`).
 */
function startsAtCapturedValue(initialValue: unknown, liveValue: unknown) {
  'worklet';
  return (
    typeof initialValue === 'number' &&
    typeof liveValue === 'number' &&
    Math.fround(initialValue) === Math.fround(liveValue)
  );
}

/** Out of a frame callback the next refresh can be one period away. */
function replacementLeadMsOf({
  replacementLeadRefreshMs,
}: NativeLayoutPlatformRules): number {
  'worklet';
  const refreshes =
    REPLACEMENT_LEAD_REFRESHES +
    (global.__frameTimestamp === undefined ? 1 : 0);
  return refreshes * replacementLeadRefreshMs;
}

function jumpsAfterDelay(tracks: (NativeLeafTrack | undefined)[]): boolean {
  'worklet';
  return (
    tracks.length > 0 &&
    tracks.every((track) => track?.durationMs === 0) &&
    tracks.some((track) => (track?.delayMs ?? 0) > 0)
  );
}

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

function withoutLeaves(
  build: LayoutAnimationBuild,
  keys: string[]
): LayoutAnimationBuild {
  'worklet';
  if (!build.style || keys.length === 0) {
    return build;
  }
  const isKept = ([key]: [string, unknown]) => !keys.includes(key);
  const { initialValues, animations } = build.style;
  return {
    ...build,
    style: {
      ...build.style,
      initialValues: Object.fromEntries(
        Object.entries(initialValues).filter(isKept)
      ),
      animations: Object.fromEntries(Object.entries(animations).filter(isKept)),
    },
  };
}

function createLayoutAnimationManager(): LayoutAnimationsManager {
  'worklet';
  const currentAnimationForTag = new Map();
  const mutableValuesForTag = new Map();
  const builds = new Map<number, LayoutAnimationBuild>();
  const easingCurveFits: EasingCurveFits = new WeakMap();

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
      platformRules: NativeLayoutPlatformRules,
      liveLeaves: LiveLayoutLeaf[]
    ): LayoutAnimationBuildSummary | undefined {
      const originMs = getStartTimestamp();
      const nativeFrameLagMs = getNativeFrameLag();
      let built: LayoutAnimation;
      try {
        built = config(yogaValues);
      } catch (error) {
        builds.set(buildId, { error, originMs });
        return undefined;
      }
      const initialValues = snapshotInitialValues(built.initialValues);
      const animations: Record<string, unknown> = { ...built.animations };
      const style: LayoutAnimation = {
        initialValues,
        animations,
        callback: (finished) => built.callback?.(finished),
      };
      const build: LayoutAnimationBuild = {
        style,
        originMs,
        mountStart: getMountStart(),
      };
      builds.set(buildId, build);
      const keys = Object.keys(animations);
      const { transform } = animations;
      const refusalOf = (
        exceededLimit: keyof NativeLayoutLimits | null,
        refusedTarget: LayoutAnimationBuildSummary['refusedTarget'] = null
      ): LayoutAnimationBuildSummary => ({
        originMs,
        nativeFrameLagMs,
        exceededLimit,
        refusedTarget,
        hasInitialOnlyKeys: false,
        jumpsAfterDelay: false,
        needsFrameDriver: false,
        replacesLiveLeaf: false,
        leaves: [],
      });
      if (keys.length > limits.leaves) {
        return refusalOf('leaves');
      }
      if (
        Array.isArray(transform) &&
        transform.length > limits.transformOperations
      ) {
        return refusalOf('transformOperations');
      }
      if (
        platformRules.movesOnlyPlanarTransforms &&
        hasMovingNonPlanarTransform(initialValues.transform, transform)
      ) {
        return refusalOf(null, 'NonPlanarTransform');
      }
      animatePlainLeaves(animations);
      const relations: Record<string, LiveLeafRelation> = {};
      const liveValues: Record<string, unknown> = {};
      for (const liveLeaf of liveLeaves) {
        const live = advanceLiveLeaf(liveLeaf, originMs);
        relations[liveLeaf.key] = relateToLiveLeaf(
          live,
          animations[liveLeaf.key] as NativeLeaf | undefined
        );
        liveValues[liveLeaf.key] = currentOfNativeLeaf(live);
      }
      const needsFrameDriver = Object.values(relations).includes('frameDriver');
      const leadMs = needsFrameDriver ? 0 : replacementLeadMsOf(platformRules);
      build.starts = {};
      for (const liveLeaf of leadMs > 0 ? liveLeaves : []) {
        const { key } = liveLeaf;
        if (
          relations[key] === 'replaces' &&
          startsAtCapturedValue(initialValues[key], liveValues[key]) &&
          isTimingWithDuration(animations[key] as NativeLeaf)
        ) {
          const startMs = originMs + leadMs;
          build.starts[key] = {
            value: replacedValueAt(liveLeaf, startMs),
            originMs: startMs,
          };
        }
      }
      const fitting = { fits: easingCurveFits, lever: leverOf(yogaValues) };
      const summaries: LayoutAnimationBuildSummary['leaves'] = [];
      let segmentsLeft = limits.segments;
      for (const key of keys) {
        const start = build.starts?.[key];
        let summary = summarizeNativeLeaf(
          key,
          start ? start.value : initialValues[key],
          animations[key],
          fitting,
          start ? segmentsLeft - REPLACEMENT_LEAD_SEGMENT_COUNT : segmentsLeft
        );
        if (start) {
          summary = withReplacementLead(
            summary,
            initialValues[key] as number,
            leadMs
          );
        }
        const segmentCount = summary.track ? segmentCountOf(summary.track) : 0;
        if (summary.exceedsSegmentBudget || segmentCount > segmentsLeft) {
          return refusalOf('segments');
        }
        segmentsLeft -= segmentCount;
        summaries.push({
          key,
          ...summary,
          continuesLiveLeaf: relations[key] === 'continues',
        });
      }
      return {
        originMs,
        nativeFrameLagMs,
        exceededLimit: null,
        refusedTarget: null,
        hasInitialOnlyKeys: Object.keys(initialValues).some(
          (key) => !(key in animations)
        ),
        jumpsAfterDelay: jumpsAfterDelay(summaries.map(({ track }) => track)),
        needsFrameDriver,
        replacesLiveLeaf: liveLeaves.some(
          ({ key }) => key in animations && relations[key] !== 'continues'
        ),
        leaves: summaries,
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
      isNativeHandover = false,
      overwrittenKeys: string[] = []
    ): boolean {
      const build = withoutLeaves(builds.get(buildId)!, overwrittenKeys);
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
        keepReplacementLeads(tag, liveLeaves, build.originMs);
        showStart(tag, animation, build.originMs);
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

  /**
   * Gives the leaf in the state that the frame driver gives it at `now`. A leaf
   * with a later start has its start value before that start.
   */
  function advanceLiveLeaf(
    { buildId, key }: LiveLayoutLeaf,
    now: number
  ): NativeLeaf {
    const { style, originMs, starts } = builds.get(buildId)!;
    const leaf = (style!.animations as Record<string, NativeLeaf>)[key];
    const start = starts?.[key];
    if (start) {
      advanceNativeLeaf(
        leaf,
        start.value,
        start.originMs,
        Math.max(now, start.originMs)
      );
    } else {
      const initialValue = (style!.initialValues as Record<string, unknown>)[
        key
      ];
      advanceNativeLeaf(leaf, initialValue, originMs, now);
    }
    return leaf;
  }

  /**
   * The value of a scalar live leaf at `timeMs`. Each advance starts the leaf
   * again, so only its `finished` flag stays from this read; the read clears
   * it.
   */
  function replacedValueAt(liveLeaf: LiveLayoutLeaf, timeMs: number): number {
    const leaf = advanceLiveLeaf(liveLeaf, timeMs) as AnimationObject;
    const value = leaf.current as number;
    leaf.finished = false;
    return value;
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
      if (liveLeaf.offset) {
        showAtOffset(leaf as AnimationObject, liveLeaf.offset);
      }
      animations[liveLeaf.key] = leaf;
      values[liveLeaf.key] = currentOfNativeLeaf(leaf);
    }
    const value = makeMutableUI(values);
    value._animation = withStyleAnimation(animations, callLayoutCallback);
    currentAnimationForTag.set(tag, animations);
    mutableValuesForTag.set(tag, value);
  }

  /**
   * Makes `current` of a scalar leaf its own value plus `offset`. Each start
   * and each frame of the leaf runs on its own value. A start can replace
   * `onFrame`.
   */
  function showAtOffset(leaf: AnimationObject, offset: number) {
    const { onStart, onFrame } = leaf;
    const moveCurrent = (distance: number) => {
      leaf.current = (leaf.current as number) + distance;
    };
    const showFramesAtOffset = () => {
      const { onFrame: onOwnFrame } = leaf;
      leaf.onFrame = (self: AnimationObject, timestamp) => {
        moveCurrent(-offset);
        const finished = onOwnFrame(self, timestamp);
        moveCurrent(offset);
        return finished;
      };
    };
    leaf.onStart = (
      self: AnimationObject,
      value: number,
      timestamp,
      previousAnimation
    ) => {
      moveCurrent(-offset);
      leaf.onFrame = onFrame;
      onStart(self, value - offset, timestamp, previousAnimation);
      moveCurrent(offset);
      showFramesAtOffset();
    };
    moveCurrent(offset);
    showFramesAtOffset();
  }

  /**
   * The first frame of a start runs at the origin of its build and moves a
   * later start of a timing to that origin. A timing that continues a live leaf
   * in its replacement lead gets the start of that leaf again, and shows its
   * start value until then.
   */
  function keepReplacementLeads(
    tag: number,
    liveLeaves: LiveLayoutLeaf[],
    originMs: number
  ) {
    for (const { buildId, key } of liveLeaves) {
      const start = builds.get(buildId)!.starts?.[key];
      const leaf: AnimationObject | undefined =
        currentAnimationForTag.get(tag)?.[key];
      if (!start || !leaf || leaf.finished || !(leaf.elapsedAtStart < 0)) {
        continue;
      }
      leaf.setStartTime?.(leaf, originMs);
      const { onFrame } = leaf;
      leaf.onFrame = (self: AnimationObject, timestamp) => {
        if (timestamp >= start.originMs) {
          self.onFrame = onFrame;
        }
        return onFrame(self, Math.max(timestamp, start.originMs));
      };
    }
  }

  /**
   * The first frame of a start shows the origin of its build. A start after
   * that origin shows its own time.
   */
  function showStart(
    tag: number,
    animation: MovableStyleLayoutAnimation,
    originMs: number
  ) {
    const value = mutableValuesForTag.get(tag);
    const now = getStartTimestamp();
    if (value?._animation !== animation || now <= originMs) {
      return;
    }
    replayBeforeNextFrame(animation.styleAnimations, originMs, now);
    animation.onFrame(animation, now);
    value._value = animation.current;
  }

  /**
   * The next frame of each leaf first plays the frames that the leaf needs to
   * reach `now` on the timeline of the build: a delay starts its animation in
   * the frame of its end, and a spring moves no more than 64 ms in one frame.
   */
  function replayBeforeNextFrame(
    entry: NestedObjectValues<AnimationObject>,
    originMs: number,
    now: number
  ) {
    if (Array.isArray(entry) || entry.onFrame === undefined) {
      for (const child of Object.values(entry)) {
        replayBeforeNextFrame(child, originMs, now);
      }
      return;
    }
    const leaf = entry as AnimationObject;
    if (leaf.finished) {
      return;
    }
    const replayTimes = replayTimesOf(leaf.__nativeTiming, originMs, now);
    const { onFrame } = leaf;
    leaf.onFrame = (self: AnimationObject, timestamp) => {
      self.onFrame = onFrame;
      return (
        replayTimes.some((replayTime) => onFrame(self, replayTime)) ||
        onFrame(self, timestamp)
      );
    };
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
    const previousStartCaller = startCaller;
    if (global._getNativeLayoutFrameLag !== undefined) {
      startCaller ??= { frameTimestamp: previousFrameTimestamp };
    }
    global.__frameTimestamp = startTimestamp;
    try {
      value.value = animation;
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
  runOnUISync(() => {
    'worklet';
    global.LayoutAnimationsManager = createLayoutAnimationManager();
  });
  isLayoutAnimationsManagerInitialized = true;
}
