import {
  BounceIn,
  BounceInDown,
  BounceOut,
  CurvedTransition,
  Easing,
  EntryExitTransition,
  FadeIn,
  FadingTransition,
  JumpingTransition,
  Keyframe,
  LinearTransition,
  SequencedTransition,
  SlideInLeft,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  ZoomOutRotate,
} from '../src';
import { defineAnimation } from '../src/animation/util';
import { logger } from '../src/common';
import type {
  AnimatableValue,
  AnimationObject,
  EasingFunction,
  EntryAnimationsValues,
  LayoutAnimation,
  LayoutAnimationValues,
  NativeLayoutLimits,
  NativeLeafTrack,
  Timestamp,
} from '../src/commonTypes';
import { LayoutAnimationType, ReduceMotion } from '../src/commonTypes';
import { initializeLayoutAnimationsManager } from '../src/layoutReanimation/animationsManager.native';
import { segmentCountOf } from '../src/layoutReanimation/nativeLeaves';
import {
  SharedTransition,
  SharedTransitionType,
} from '../src/layoutReanimation/SharedTransition';
import { makeMutable } from '../src/mutables';
import { ReducedMotionManager } from '../src/ReducedMotion';

jest.mock('../src/featureFlags', () => ({
  ...jest.requireActual('../src/featureFlags'),
  getStaticFeatureFlag: (name: string) =>
    name === 'IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION',
}));

jest.mock('react-native-worklets', () =>
  jest.requireActual('../../react-native-worklets/src/mock')
);

initializeLayoutAnimationsManager();
const manager = globalThis.LayoutAnimationsManager;
const originalGlobals = {
  frameTimestamp: globalThis.__frameTimestamp,
  getAnimationTimestamp: globalThis._getAnimationTimestamp,
  maybeFlushUIUpdatesQueue: globalThis._maybeFlushUIUpdatesQueue,
  notifyAboutEnd: globalThis._notifyAboutEnd,
  notifyAboutProgress: globalThis._notifyAboutProgress,
  requestAnimationFrameFinalizer: globalThis.requestAnimationFrameFinalizer,
};

function spyOnFatalErrors() {
  // @ts-expect-error React Native does not declare ErrorUtils on the global object.
  const errorUtils = globalThis.ErrorUtils;
  return jest
    .spyOn(errorUtils, 'reportFatalError')
    .mockImplementation(() => undefined);
}

function makeConfig(startTimestamps: number[]) {
  return (): LayoutAnimation => {
    const originXAnimation: AnimationObject = {
      current: 1,
      onStart(
        animation: AnimationObject,
        _value: AnimatableValue,
        timestamp: Timestamp
      ) {
        startTimestamps.push(timestamp);
        animation.current = 0;
      },
      onFrame(animation: AnimationObject) {
        animation.current = 1;
        return true;
      },
    };

    return {
      initialValues: { originX: 0 },
      // LayoutAnimation's public type describes resolved style values even
      // though the manager receives animation objects at runtime.
      animations: { originX: originXAnimation as unknown as number },
    };
  };
}

function makePendingConfig(callback: jest.Mock) {
  return (): LayoutAnimation => ({
    initialValues: { originX: 0 },
    animations: {
      originX: {
        current: 0,
        onStart: jest.fn(),
        onFrame() {
          return false;
        },
      } as unknown as number,
    },
    callback,
  });
}

const NATIVE_LIMITS: NativeLayoutLimits = {
  leaves: 6,
  transformOperations: 4,
  segments: 64,
};
const LIMITS = { ...NATIVE_LIMITS, leaves: 3, segments: 8 };
const PLATFORM_RULES = {
  movesOnlyPlanarTransforms: false,
  replacementLeadRefreshMs: 0,
};

const linearPhase = (toValue: number | string, durationMs: number) => ({
  kind: 'timing',
  durationMs,
  toValue,
  easing: { kind: 'linear' },
});

/** The segments of the track of a leaf of numbers. */
const scalarSegmentsOf = (track: NativeLeafTrack | undefined) =>
  track?.kind === 'scalar' ? track.segments : undefined;

/** The timeline of each operation of the track of a `transform` leaf. */
const timelinesOf = (track: NativeLeafTrack | undefined) =>
  track?.kind === 'transform' ? track.operations : undefined;

const onUIRuntime = <T>(create: () => T): T => {
  const runtimeKind = globalThis.__RUNTIME_KIND;
  globalThis.__RUNTIME_KIND = 2;
  try {
    return create();
  } finally {
    globalThis.__RUNTIME_KIND = runtimeKind;
  }
};

describe('LayoutAnimationsManager', () => {
  let frameFinalizers: Array<() => void>;
  let getAnimationTimestamp: jest.Mock;

  beforeEach(() => {
    frameFinalizers = [];
    getAnimationTimestamp = jest.fn();
    globalThis.__frameTimestamp = undefined;
    globalThis._getAnimationTimestamp = getAnimationTimestamp;
    globalThis.requestAnimationFrameFinalizer = (callback) => {
      frameFinalizers.push(callback);
    };
    globalThis._notifyAboutProgress = jest.fn();
    globalThis._notifyAboutEnd = jest.fn();
    globalThis._maybeFlushUIUpdatesQueue = jest.fn();
  });

  afterEach(() => {
    frameFinalizers.splice(0).forEach((finalizer) => finalizer());
    globalThis.__frameTimestamp = originalGlobals.frameTimestamp;
    globalThis._getAnimationTimestamp = originalGlobals.getAnimationTimestamp;
    globalThis.requestAnimationFrameFinalizer =
      originalGlobals.requestAnimationFrameFinalizer;
    globalThis._notifyAboutProgress = originalGlobals.notifyAboutProgress;
    globalThis._notifyAboutEnd = originalGlobals.notifyAboutEnd;
    globalThis._maybeFlushUIUpdatesQueue =
      originalGlobals.maybeFlushUIUpdatesQueue;
  });

  test('initializes only once', () => {
    initializeLayoutAnimationsManager();

    expect(globalThis.LayoutAnimationsManager).toBe(manager);
  });

  test('uses one start timestamp for animations started before the next frame', () => {
    const startTimestamps: number[] = [];
    const config = makeConfig(startTimestamps);
    getAnimationTimestamp.mockReturnValueOnce(100).mockReturnValueOnce(200);

    manager.start(1, LayoutAnimationType.LAYOUT, {}, config);
    manager.start(2, LayoutAnimationType.LAYOUT, {}, config);

    expect(startTimestamps).toEqual([100, 100]);
    expect(getAnimationTimestamp).toHaveBeenCalledTimes(1);
    expect(globalThis.__frameTimestamp).toBeUndefined();

    frameFinalizers.splice(0).forEach((finalizer) => finalizer());
    manager.start(3, LayoutAnimationType.LAYOUT, {}, config);

    expect(startTimestamps).toEqual([100, 100, 200]);
    expect(getAnimationTimestamp).toHaveBeenCalledTimes(2);
    expect(globalThis.__frameTimestamp).toBeUndefined();
  });

  test('uses the timestamp already shared by the current frame', () => {
    const startTimestamps: number[] = [];
    const config = makeConfig(startTimestamps);
    globalThis.__frameTimestamp = 300;

    manager.start(4, LayoutAnimationType.LAYOUT, {}, config);
    manager.start(5, LayoutAnimationType.LAYOUT, {}, config);

    expect(startTimestamps).toEqual([300, 300]);
    expect(getAnimationTimestamp).not.toHaveBeenCalled();
    expect(globalThis.__frameTimestamp).toBe(300);
  });

  test('does not report native ends across three replacements', () => {
    const callbacks = [jest.fn(), jest.fn(), jest.fn(), jest.fn()];

    callbacks.forEach((callback) => {
      manager.start(
        6,
        LayoutAnimationType.LAYOUT,
        {},
        makePendingConfig(callback)
      );
    });

    callbacks.slice(0, -1).forEach((callback) => {
      expect(callback).toHaveBeenCalledWith(false);
    });
    expect(callbacks.at(-1)).not.toHaveBeenCalled();
    expect(globalThis._notifyAboutEnd).not.toHaveBeenCalled();

    manager.stop(6);
  });

  test('does not report a native end when stopping a replacement', () => {
    const previousCallback = jest.fn();
    const replacementCallback = jest.fn();

    manager.start(
      8,
      LayoutAnimationType.LAYOUT,
      {},
      makePendingConfig(previousCallback)
    );
    manager.start(
      8,
      LayoutAnimationType.LAYOUT,
      {},
      makePendingConfig(replacementCallback)
    );
    manager.stop(8);

    expect(previousCallback).toHaveBeenCalledWith(false);
    expect(replacementCallback).toHaveBeenCalledWith(false);
    expect(globalThis._notifyAboutEnd).not.toHaveBeenCalled();
  });

  test('reports exactly one native end when an animation finishes', () => {
    manager.start(7, LayoutAnimationType.EXITING, {}, makeConfig([]));

    expect(globalThis._notifyAboutEnd).toHaveBeenCalledTimes(1);
    expect(globalThis._notifyAboutEnd).toHaveBeenCalledWith(7, true);
  });

  test('keeps the listener of a new animation started by the end callback', () => {
    const tag = 84;
    const second = jest.fn();
    const first = jest.fn(() => {
      manager.start(
        tag,
        LayoutAnimationType.LAYOUT,
        {},
        makePendingConfig(second)
      );
    });
    manager.start(tag, LayoutAnimationType.LAYOUT, {}, () => ({
      ...makeConfig([])(),
      callback: first,
    }));

    expect(first).toHaveBeenCalledWith(true);
    expect(globalThis._notifyAboutEnd).toHaveBeenCalledTimes(1);
    expect(globalThis._notifyAboutProgress).toHaveBeenCalledTimes(2);
    expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(tag, {
      originX: 0,
    });
    manager.stop(tag);
    expect(second).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith(false);
    expect(globalThis._notifyAboutEnd).toHaveBeenCalledTimes(1);
  });

  test('does not send progress when a leaf stops its own frame', () => {
    const tag = 85;
    const callback = jest.fn();
    const leaf: AnimationObject = {
      current: 0,
      onStart: jest.fn(),
      onFrame() {
        manager.stop(tag);
        return false;
      },
    };
    manager.start(tag, LayoutAnimationType.LAYOUT, {}, () => ({
      initialValues: { originX: 0 },
      animations: { originX: leaf as unknown as number },
      callback,
    }));

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(false);
    expect(globalThis._notifyAboutProgress).not.toHaveBeenCalled();
    expect(globalThis._notifyAboutEnd).not.toHaveBeenCalled();
  });

  test('reports both completions when a tag restarts before a pull', () => {
    const config = makeConfig([]);

    manager.start(9, LayoutAnimationType.LAYOUT, {}, config);
    manager.start(9, LayoutAnimationType.LAYOUT, {}, config);

    expect(globalThis._notifyAboutEnd).toHaveBeenCalledTimes(2);
    expect(globalThis._notifyAboutEnd).toHaveBeenNthCalledWith(1, 9, false);
    expect(globalThis._notifyAboutEnd).toHaveBeenNthCalledWith(2, 9, false);
  });

  describe('when an animation interrupts a running one', () => {
    const ANIMATION_DURATION = 100;
    const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
    let frames: FrameRequestCallback[];

    // Animates linearly from the value it starts at to `toValue`
    function makeLinearAnimation(
      toValue: number,
      duration = ANIMATION_DURATION
    ) {
      let startValue = 0;
      let startTimestamp = 0;
      const animation: AnimationObject = {
        current: toValue,
        onStart(_animation, value, timestamp) {
          startValue = value as number;
          startTimestamp = timestamp;
          animation.current = startValue;
        },
        onFrame(_animation, timestamp) {
          const progress = Math.min((timestamp - startTimestamp) / duration, 1);
          animation.current = startValue + (toValue - startValue) * progress;
          return progress === 1;
        },
      };
      // LayoutAnimation's public type describes resolved style values
      return animation as unknown as number;
    }

    // Starts an entering animation at 100 ms, and runs it until it's 40% done. The next
    // animation then starts at 140 ms.
    function startAndRunTo40Percent(
      tag: number,
      enteringAnimation: LayoutAnimation,
      type = LayoutAnimationType.ENTERING
    ) {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(tag, type, {}, () => enteringAnimation);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(116);
      frames.splice(0).forEach((frame) => frame(116));
      getAnimationTimestamp.mockReturnValue(140);
      frames.splice(0).forEach((frame) => frame(140));
    }

    const linear = (toValue: number) =>
      withTiming(toValue, { duration: 1000, easing: Easing.linear });
    const restartTimestamp = 700;

    // Starts an opacity timing at 100 ms in a mount that blocks until 700 ms.
    function startBlocked(tag: number) {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(tag, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
    }

    test('restarts an animation whose first frame comes after a blocked mount', () => {
      startBlocked(20);
      frames.splice(0).forEach((frame) => frame(100));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(20, {
        opacity: 0,
      });

      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(20, {
        opacity: expect.closeTo((750 - restartTimestamp) / 1000),
      });
      manager.stop(20);
    });

    test('measures the block once for all animations that start together', () => {
      getAnimationTimestamp.mockReturnValue(100);
      for (const tag of [21, 22]) {
        manager.start(tag, LayoutAnimationType.ENTERING, {}, () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }));
      }
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValueOnce(700).mockReturnValue(900);
      frames.splice(0).forEach((frame) => frame(750));
      frames.splice(0).forEach((frame) => frame(800));

      for (const tag of [21, 22]) {
        expect(globalThis._notifyAboutProgress).toHaveBeenCalledWith(tag, {
          opacity: expect.closeTo((800 - restartTimestamp) / 1000),
        });
      }
      manager.stop(21);
      manager.stop(22);
    });

    test('moves a retained property with a retarget in the same blocked mount', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(29, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      manager.start(29, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(29, {
        opacity: expect.closeTo((750 - restartTimestamp) / 1000),
        width: expect.closeTo(((750 - restartTimestamp) / 1000) * 50),
      });
      manager.stop(29);
    });

    test('resumes a retained property from its progress when a retarget mount blocks', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(30, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(116);
      frames.splice(0).forEach((frame) => frame(116));
      getAnimationTimestamp.mockReturnValue(500);
      frames.splice(0).forEach((frame) => frame(500));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      manager.start(30, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(1100);
      frames.splice(0).forEach((frame) => frame(500));
      frames.splice(0).forEach((frame) => frame(1150));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(30, {
        opacity: expect.closeTo(0.4 + 50 / 1000),
        width: expect.closeTo((50 / 1000) * 50),
      });
      manager.stop(30);
    });

    test('keeps the values that finished at the start of a restarted animation', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(27, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0, zIndex: 0, width: 0 },
        animations: {
          opacity: linear(1),
          zIndex: 5,
          width: withTiming(50, { duration: 0 }),
        },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(27, {
        opacity: expect.closeTo((750 - restartTimestamp) / 1000),
        zIndex: 5,
        width: 50,
      });
      manager.stop(27);
    });

    test('calls back once for a sequence step that finished at the start of a restarted animation', () => {
      const firstStepCallback = jest.fn();
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(28, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: {
          opacity: withSequence(
            withTiming(0.5, { duration: 0 }, firstStepCallback),
            linear(1)
          ),
        },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(firstStepCallback).toHaveBeenCalledTimes(1);
      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(28, {
        opacity: expect.closeTo(0.5 + 0.5 * ((750 - restartTimestamp) / 1000)),
      });
      manager.stop(28);
    });

    test('keeps the progress of the animation a moved delay waits on', () => {
      const fade = (toValue: number) =>
        withTiming(toValue, { duration: 300, easing: Easing.linear });
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(32, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: fade(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(116);
      frames.splice(0).forEach((frame) => frame(116));
      getAnimationTimestamp.mockReturnValue(250);
      frames.splice(0).forEach((frame) => frame(250));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      manager.start(32, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: {},
        animations: { opacity: withDelay(100, fade(0)) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(850);
      frames.splice(0).forEach((frame) => frame(850));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(32, {
        opacity: expect.closeTo(0.5),
      });

      frames.splice(0).forEach((frame) => frame(900));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(32, {
        opacity: expect.closeTo(200 / 300),
      });
      manager.stop(32);
    });

    test('continues a retained timing after a moved delay without counting the block again', () => {
      const linearWidth = () =>
        withTiming(400, { duration: 300, easing: Easing.linear });
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(35, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 100 },
        animations: { width: linearWidth() },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(116);
      frames.splice(0).forEach((frame) => frame(116));
      getAnimationTimestamp.mockReturnValue(250);
      frames.splice(0).forEach((frame) => frame(250));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      manager.start(35, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: {},
        animations: { width: withDelay(100, linearWidth()) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(290);
      frames.splice(0).forEach((frame) => frame(290));
      frames.splice(0).forEach((frame) => frame(386));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(35, {
        width: expect.closeTo(346),
      });

      frames.splice(0).forEach((frame) => frame(402));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(35, {
        width: expect.closeTo(362),
      });
      manager.stop(35);
    });

    const linearCustom = (toValue: number) =>
      defineAnimation<AnimationObject>(toValue, () => ({
        current: toValue,
        onStart(animation, value, timestamp) {
          animation.startValue = value;
          animation.startedAt = timestamp;
          animation.current = value;
        },
        onFrame(animation, timestamp) {
          const progress = Math.min((timestamp - animation.startedAt) / 300, 1);
          animation.current =
            animation.startValue + (toValue - animation.startValue) * progress;
          return progress === 1;
        },
      }));

    test('moves the start of a custom animation without setStartTime', () => {
      const width = makeMutable(0);
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(33, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linearCustom(1) as unknown as number },
        callback: () => {
          width.value = withTiming(100, {
            duration: 300,
            easing: Easing.linear,
          });
        },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(116));
      frames.splice(0).forEach((frame) => frame(716));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(33, {
        opacity: expect.closeTo(16 / 300),
      });

      globalThis.__frameTimestamp = 1000;
      frames.splice(0).forEach((frame) => frame(1000));
      globalThis.__frameTimestamp = 1016;
      frames.splice(0).forEach((frame) => frame(1016));
      globalThis.__frameTimestamp = undefined;

      expect(width.value).toBeCloseTo((16 / 300) * 100);
    });

    test('restarts a repeated custom animation on time after its start moved', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(34, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: {
          opacity: withRepeat(linearCustom(1), 2) as unknown as number,
        },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(116));
      frames.splice(0).forEach((frame) => frame(1000));
      frames.splice(0).forEach((frame) => frame(1016));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(34, {
        opacity: expect.closeTo(16 / 300),
      });
      manager.stop(34);
    });

    test('does not restart an animation whose first frame is on time', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(23, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(130);
      frames.splice(0).forEach((frame) => frame(130));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(23, {
        opacity: expect.closeTo(0.03),
      });
      manager.stop(23);
    });

    test('does not restart an animation that starts inside a frame', () => {
      globalThis.__frameTimestamp = 100;
      manager.start(24, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      globalThis.__frameTimestamp = undefined;
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(700));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(24, {
        opacity: expect.closeTo(0.6),
      });
      manager.stop(24);
    });

    test('lets a later retarget continue the restarted timing', () => {
      const callbackTimestamps: Array<number | undefined> = [];
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(25, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
        callback: () => callbackTimestamps.push(globalThis.__frameTimestamp),
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(760);
      manager.start(25, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));

      expect(callbackTimestamps).toEqual([760]);
      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(25, {
        opacity: expect.closeTo((760 - restartTimestamp) / 1000),
        width: 0,
      });

      getAnimationTimestamp.mockReturnValue(776);
      frames.splice(0).forEach((frame) => frame(776));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(25, {
        opacity: expect.closeTo((776 - restartTimestamp) / 1000),
        width: expect.closeTo((16 / 1000) * 50),
      });
      manager.stop(25);
    });

    test('measures the block once for a build and a direct start and shifts both fades', () => {
      const config = () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      });
      getAnimationTimestamp.mockReturnValue(100);
      const summary = manager.build(90, {}, config, LIMITS, PLATFORM_RULES, []);
      manager.start(91, LayoutAnimationType.LAYOUT, {}, config);
      manager.startBuilt(90, LayoutAnimationType.LAYOUT, 90, []);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(summary?.originMs).toBe(100);
      expect(getAnimationTimestamp).toHaveBeenCalledTimes(2);
      expect(globalThis._notifyAboutProgress).toHaveBeenCalledWith(90, {
        opacity: expect.closeTo((750 - restartTimestamp) / 1000),
      });
      expect(globalThis._notifyAboutProgress).toHaveBeenCalledWith(91, {
        opacity: expect.closeTo((750 - restartTimestamp) / 1000),
      });
      manager.stop(90);
      manager.stop(91);
    });

    test('shifts a new fallback spring and a direct spring by the same time', () => {
      const progress = globalThis._notifyAboutProgress as jest.Mock;
      const config = () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: withSpring(1) },
      });
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(93, {}, config, LIMITS, PLATFORM_RULES, []);
      manager.startBuilt(93, LayoutAnimationType.LAYOUT, 93, []);
      manager.start(94, LayoutAnimationType.LAYOUT, {}, config);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      const opacityOf = (tag: number) =>
        progress.mock.calls.filter(([callTag]) => callTag === tag).at(-1)?.[1]
          .opacity as number;
      for (const timestamp of [100, 716, 732]) {
        frames.splice(0).forEach((frame) => frame(timestamp));

        expect(opacityOf(93)).toBe(opacityOf(94));
      }
      expect(opacityOf(93)).toBeGreaterThan(0);
      expect(opacityOf(93)).toBeLessThan(0.5);
      manager.stop(93);
      manager.stop(94);
    });

    test('keeps the original start time when a later batch replays a build', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(
        95,
        {},
        () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      manager.startBuilt(95, LayoutAnimationType.LAYOUT, 95, []);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(1300);
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(95, {
        opacity: expect.closeTo((750 - 100) / 1000),
      });
      manager.stop(95);
    });

    test('keeps the native clock when a single build hands over before the first frame', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(
        98,
        {},
        () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      manager.startBuilt(98, LayoutAnimationType.LAYOUT, 98, [], true);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(98, {
        opacity: expect.closeTo((750 - 100) / 1000),
      });
      manager.stop(98);
    });

    test('does not move a build that starts inside a frame', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(
        96,
        {},
        () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      globalThis.__frameTimestamp = 100;
      manager.startBuilt(96, LayoutAnimationType.LAYOUT, 96, []);
      globalThis.__frameTimestamp = undefined;
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(96, {
        opacity: expect.closeTo((750 - 100) / 1000),
      });
      manager.stop(96);
    });

    test('keeps the start time when a build continues a running animation', () => {
      getAnimationTimestamp.mockReturnValue(0);
      manager.start(97, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(16);
      frames.splice(0).forEach((frame) => frame(16));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(
        97,
        {},
        () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      manager.startBuilt(97, LayoutAnimationType.LAYOUT, 97, []);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(
        97,
        expect.objectContaining({ opacity: expect.closeTo((750 - 100) / 1000) })
      );
      manager.stop(97);
    });

    test('does not step a continued spring over the block of its retarget mount', () => {
      const progress = globalThis._notifyAboutProgress as jest.Mock;
      getAnimationTimestamp.mockReturnValue(100);
      manager.start(92, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: withSpring(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      for (let timestamp = 116; timestamp <= 284; timestamp += 16) {
        getAnimationTimestamp.mockReturnValue(timestamp);
        frames.splice(0).forEach((frame) => frame(timestamp));
        frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      }
      getAnimationTimestamp.mockReturnValue(300);
      manager.start(92, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: {},
        animations: { opacity: withSpring(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      const opacityAtRetarget = progress.mock.lastCall?.[1].opacity as number;
      getAnimationTimestamp.mockReturnValue(900);
      const callsAtRetarget = progress.mock.calls.length;
      frames.splice(0).forEach((frame) => frame(900));

      expect(opacityAtRetarget).toBeGreaterThan(0);
      expect(opacityAtRetarget).toBeLessThan(1);
      expect(progress.mock.calls.length).toBe(callsAtRetarget + 1);
      expect(progress).toHaveBeenLastCalledWith(92, {
        opacity: expect.closeTo(opacityAtRetarget, 6),
      });

      frames.splice(0).forEach((frame) => frame(916));

      expect(progress.mock.lastCall?.[1].opacity).toBeGreaterThan(
        opacityAtRetarget
      );
      manager.stop(92);
    });

    beforeEach(() => {
      frames = [];
      globalThis.requestAnimationFrame = (callback) => {
        frames.push(callback);
        return frames.length;
      };
    });

    afterEach(() => {
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    });

    test('drops the old shared clock and passes retained property state to a replacement', () => {
      const previousWidth = makeLinearAnimation(100);
      startAndRunTo40Percent(
        15,
        {
          initialValues: { width: 0, sharedTransitionGeometryProgress: 0 },
          animations: {
            width: previousWidth,
            sharedTransitionGeometryProgress: makeLinearAnimation(1, 1000),
          },
        },
        LayoutAnimationType.SHARED_ELEMENT_TRANSITION
      );
      const onStart = jest.fn(
        (
          animation: AnimationObject,
          value: AnimatableValue,
          _timestamp: Timestamp,
          _previous: AnimationObject
        ) => {
          animation.current = value;
        }
      );
      manager.start(
        15,
        LayoutAnimationType.SHARED_ELEMENT_TRANSITION,
        {},
        () => ({
          initialValues: { width: 40 },
          animations: {
            width: {
              current: 40,
              onStart,
              onFrame: () => true,
            } as unknown as number,
          },
        })
      );
      expect(onStart.mock.calls[0][3]).toBe(previousWidth);
      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(15, {
        width: 40,
      });
      frames.splice(0).forEach((frame) => frame(240));
      expect(globalThis._notifyAboutEnd).toHaveBeenCalledTimes(1);
      expect(globalThis._notifyAboutEnd).toHaveBeenCalledWith(15, false);
    });

    test('replaces the active properties when a shared transition changes mode', () => {
      const values = { currentWidth: 30, targetWidth: 90 };
      const builtIn = SharedTransition.duration(600);
      const custom = SharedTransition.custom(() => {
        'worklet';
        return {
          width: makeLinearAnimation(90),
          opacity: makeLinearAnimation(0.5),
        };
      });
      const progress = SharedTransition.duration(600).defaultTransitionType(
        SharedTransitionType.PROGRESS_ANIMATION
      );
      for (const [transition, keys] of [
        [builtIn, ['sharedTransitionGeometryProgress']],
        [custom, ['opacity', 'width']],
        [progress, ['width']],
        [builtIn, ['sharedTransitionGeometryProgress']],
      ] as const) {
        manager.start(
          17,
          LayoutAnimationType.SHARED_ELEMENT_TRANSITION,
          values,
          transition.build()
        );
        const updates = jest.mocked(globalThis._notifyAboutProgress).mock
          .lastCall?.[1];
        expect(Object.keys(updates ?? {}).sort()).toEqual(keys);
      }
      manager.stop(17);
    });

    test('starts an exiting animation from the current values', () => {
      startAndRunTo40Percent(10, {
        initialValues: { opacity: 0 },
        animations: { opacity: makeLinearAnimation(1) },
      });

      manager.start(10, LayoutAnimationType.EXITING, {}, () => ({
        initialValues: { opacity: 1 },
        animations: { opacity: makeLinearAnimation(0) },
      }));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(10, {
        opacity: 0.4,
      });
      manager.stop(10);
    });

    test('keeps the initial values that the interrupted animation does not drive', () => {
      startAndRunTo40Percent(11, {
        initialValues: { transform: [{ scale: 0 }] },
        animations: { transform: [{ scale: makeLinearAnimation(1) }] },
      });

      manager.start(11, LayoutAnimationType.EXITING, {}, () => ({
        initialValues: {
          opacity: 1,
          transform: [{ scale: 1 }, { translateX: 0 }],
        },
        animations: {
          opacity: makeLinearAnimation(0),
          transform: [
            { scale: makeLinearAnimation(0) },
            { translateX: makeLinearAnimation(100) },
          ],
        },
      }));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(11, {
        opacity: 1,
        transform: [{ scale: 0.4 }, { translateX: 0 }],
      });
      manager.stop(11);
    });

    test('starts from a static value of the interrupted animation', () => {
      // `withStyleAnimation` turns a static value into an animation when it starts
      startAndRunTo40Percent(13, {
        initialValues: { opacity: 0, transform: [{ scale: 0 }] },
        animations: {
          opacity: 0.5,
          transform: [{ scale: makeLinearAnimation(1) }],
        },
      });

      manager.start(13, LayoutAnimationType.EXITING, {}, () => ({
        initialValues: { opacity: 1 },
        animations: { opacity: makeLinearAnimation(0) },
      }));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(13, {
        opacity: 0.5,
        transform: [{ scale: 0.4 }],
      });
      manager.stop(13);
    });

    test('keeps an initial value whose parts the interrupted animation drives', () => {
      startAndRunTo40Percent(14, {
        initialValues: { transform: [{ matrix: [0, 0] }] },
        animations: {
          transform: [
            { matrix: [makeLinearAnimation(1), makeLinearAnimation(1)] },
          ],
        },
      });
      const keepStartValue: AnimationObject = {
        current: undefined,
        onStart(animation, value) {
          animation.current = value;
        },
        onFrame: () => false,
      };

      manager.start(14, LayoutAnimationType.EXITING, {}, () => ({
        initialValues: { transform: [{ matrix: [1, 1] }] },
        animations: {
          transform: [{ matrix: keepStartValue as unknown as number[] }],
        },
      }));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(14, {
        transform: [{ matrix: [1, 1] }],
      });
      manager.stop(14);
    });

    test('starts other animations from their initial values', () => {
      startAndRunTo40Percent(12, {
        initialValues: { opacity: 0 },
        animations: { opacity: makeLinearAnimation(1) },
      });

      manager.start(12, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 1 },
        animations: { opacity: makeLinearAnimation(0) },
      }));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(12, {
        opacity: 1,
      });
      manager.stop(12);
    });
  });

  describe('unsupported props warning', () => {
    function startTransformOrigin(tag: number, type: LayoutAnimationType) {
      manager.start(tag, type, {}, () => ({
        initialValues: { transformOrigin: [0, 0, 0] },
        animations: {
          transformOrigin: [0, 0, 0].map(
            () =>
              ({
                current: 0,
                onStart: jest.fn(),
                onFrame: () => false,
              }) as unknown as number
          ),
        },
      }));
      manager.stop(tag);
    }

    test('warns once per layout animation prop', () => {
      const warn = jest.spyOn(logger, 'warn').mockImplementation();

      startTransformOrigin(20, LayoutAnimationType.LAYOUT);

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("'transformOrigin' property is not officially")
      );
      warn.mockRestore();
    });

    test('does not warn about the props of a shared transition', () => {
      const warn = jest.spyOn(logger, 'warn').mockImplementation();

      startTransformOrigin(21, LayoutAnimationType.SHARED_ELEMENT_TRANSITION);

      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('platform transform rules before native fitting', () => {
    let buildId = 8100;
    const summaryOf = (
      kind: string,
      initial: number | string,
      target: number | string,
      movesOnlyPlanarTransforms = true,
      easing: EasingFunction = Easing.linear,
      reduceMotion = ReduceMotion.Never
    ) => {
      const config = jest.fn(
        () =>
          ({
            initialValues: { originX: 0, transform: [{ [kind]: initial }] },
            animations: {
              originX: withTiming(40, { duration: 300 }),
              transform: [
                {
                  [kind]: withTiming(target, {
                    duration: 300,
                    easing,
                    reduceMotion,
                  }),
                },
              ],
            },
          }) as LayoutAnimation
      );
      const id = ++buildId;
      const summary = manager.build(
        id,
        {},
        () => onUIRuntime(config),
        LIMITS,
        { movesOnlyPlanarTransforms, replacementLeadRefreshMs: 0 },
        []
      )!;
      manager.releaseBuilt(id);
      return { summary, config };
    };

    test.each([
      ['rotateX', '0deg', '45deg'],
      ['rotateY', '0rad', '1rad'],
      ['perspective', 500, 800],
    ] as const)(
      '%s refuses before the easing runs and calls the builder once',
      (kind, initial, target) => {
        const easing = jest.fn((t: number) => t * t);
        const { summary, config } = summaryOf(
          kind,
          initial,
          target,
          true,
          easing
        );
        expect(summary).toMatchObject({
          exceededLimit: null,
          refusedTarget: 'NonPlanarTransform',
          leaves: [],
        });
        expect(easing).not.toHaveBeenCalled();
        expect(config).toHaveBeenCalledTimes(1);
      }
    );

    test.each(['rotateX', 'rotateY', 'perspective'])(
      'a constant %s next to a moving position keeps its tracks',
      (kind) => {
        const value = kind === 'perspective' ? 500 : '0deg';
        const { summary } = summaryOf(kind, value, value);
        expect(summary.refusedTarget).toBeNull();
        expect(summary.leaves.map(({ track }) => track?.kind)).toEqual([
          'scalar',
          'transform',
        ]);
      }
    );

    test('a platform that plays 3D transforms keeps the moving track', () => {
      const { summary } = summaryOf('rotateX', '0deg', '45deg', false);
      expect(summary.refusedTarget).toBeNull();
      expect(summary.leaves[1].track?.kind).toBe('transform');
    });

    test('a reduced-motion transform takes no early platform refusal', () => {
      const { summary } = summaryOf(
        'rotateX',
        '0deg',
        '45deg',
        true,
        Easing.linear,
        ReduceMotion.Always
      );
      expect(summary.refusedTarget).toBeNull();
    });

    test('an angle with another unit keeps the late value check', () => {
      const { summary } = summaryOf('rotateX', '0deg', '0rad');
      expect(summary.refusedTarget).toBeNull();
      expect(summary.leaves[1].track).toBeUndefined();
    });

    test('a perspective change below the native length tolerance takes no early refusal', () => {
      const { summary } = summaryOf('perspective', 500, 500.005);
      expect(summary.refusedTarget).toBeNull();
    });

    test('a change below the native operation tolerance takes no early refusal', () => {
      const { summary } = summaryOf('rotateX', '0rad', '0.00005rad');
      expect(summary.refusedTarget).toBeNull();
    });
  });

  describe('builds', () => {
    const summaryOf = (buildId: number, config: () => LayoutAnimation) =>
      manager.build(buildId, {}, config, LIMITS, PLATFORM_RULES, []);

    test('the builder runs one time for a build and its frame-driven start', () => {
      const startTimestamps: number[] = [];
      const config = jest.fn(makeConfig(startTimestamps));
      getAnimationTimestamp.mockReturnValueOnce(100).mockReturnValueOnce(200);

      const summary = summaryOf(1, config);
      manager.startBuilt(10, LayoutAnimationType.LAYOUT, 1, []);

      expect(config).toHaveBeenCalledTimes(1);
      expect(summary?.originMs).toBe(100);
      expect(startTimestamps).toEqual([100]);
    });

    test.each([
      ['a build', 43, 18, ['originX'], [undefined]],
      [
        'a refused build',
        44,
        19,
        ['originX', 'originY', 'width', 'height'],
        [],
      ],
    ])(
      'in %s, a factory with no control points gives no track and runs once, at the frame-driven start',
      (_, buildId, tag, keys, tracks) => {
        getAnimationTimestamp.mockReturnValue(100);
        const factory = jest.fn(() => Easing.linear);
        const config = () =>
          onUIRuntime(
            () =>
              ({
                initialValues: Object.fromEntries(keys.map((key) => [key, 0])),
                animations: Object.fromEntries(
                  keys.map((key) => [
                    key,
                    withTiming(40, { duration: 300, easing: { factory } }),
                  ])
                ),
              }) as LayoutAnimation
          );

        const summary = summaryOf(buildId, config);
        const callsAtBuild = factory.mock.calls.length;
        manager.startBuilt(tag, LayoutAnimationType.LAYOUT, buildId, []);
        manager.stop(tag);

        expect(summary?.leaves.map(({ track }) => track)).toEqual(tracks);
        expect(callsAtBuild).toBe(0);
        expect(factory).toHaveBeenCalledTimes(keys.length);
      }
    );

    describe('an animation made before UI reduced motion turns on', () => {
      const timing = (toValue: number, reduceMotion?: ReduceMotion) =>
        withTiming(toValue, {
          duration: 300,
          easing: Easing.linear,
          reduceMotion,
        });

      test.each([
        ['an unset policy', () => timing(40), false, 40],
        ['Never', () => timing(40, ReduceMotion.Never), true, 0],
        ['System', () => timing(40, ReduceMotion.System), true, 0],
        [
          'an unset policy in a delay',
          () => withDelay(100, timing(40)),
          false,
          40,
        ],
        [
          'an unset policy in a sequence',
          () => withSequence(timing(20), timing(40)),
          false,
          40,
        ],
      ])(
        'with %s, has a track only when the frame driver animates',
        (_, makeAnimation, hasTrack, firstValue) => {
          getAnimationTimestamp.mockReturnValue(100);
          const animation = onUIRuntime(makeAnimation);
          const uiReducedMotion = ReducedMotionManager.uiValue.value;
          try {
            ReducedMotionManager.uiValue.value = true;
            const summary = summaryOf(45, () => ({
              initialValues: { originX: 0 },
              animations: { originX: animation as unknown as number },
            }));
            manager.startBuilt(23, LayoutAnimationType.LAYOUT, 45, []);
            const progress = jest.mocked(globalThis._notifyAboutProgress).mock
              .calls[0][1];
            manager.stop(23);

            expect(summary?.leaves[0].track !== undefined).toBe(hasTrack);
            expect(progress).toEqual({ originX: firstValue });
          } finally {
            ReducedMotionManager.uiValue.value = uiReducedMotion;
          }
        }
      );
    });

    test('the summary gives each leaf with its initial value', () => {
      const summary = summaryOf(2, () => ({
        initialValues: { originX: 5, opacity: 1 },
        animations: {
          originX: {
            __nativeTiming: {
              phases: [
                { kind: 'hold', durationMs: 10 },
                { kind: 'hold', durationMs: 20 },
                linearPhase(9, 100),
              ],
            },
          } as unknown as number,
          originY: {
            reduceMotion: true,
            __nativeTiming: { phases: [linearPhase(9, 100)] },
          } as unknown as number,
        },
      }));
      manager.releaseBuilt(2);

      expect(summary).toMatchObject({
        exceededLimit: null,
        hasInitialOnlyKeys: true,
        needsFrameDriver: false,
        leaves: [
          {
            key: 'originX',
            initialValue: 5,
            track: {
              delayMs: 30,
              durationMs: 100,
              segments: [{ endOffset: 1, endValue: 9 }],
            },
            continuesLiveLeaf: false,
          },
          { key: 'originY', initialValue: undefined },
        ],
      });
    });

    test('a scalar leaf whose end value is a string has no track', () => {
      const summary = summaryOf(6, () => ({
        initialValues: { originX: 5 },
        animations: {
          originX: {
            __nativeTiming: { phases: [linearPhase('9px', 100)] },
          } as unknown as number,
        },
      }));
      manager.releaseBuilt(6);

      expect(summary?.leaves).toEqual([
        { key: 'originX', initialValue: 5, continuesLiveLeaf: false },
      ]);
    });

    test('the summary has no leaves when the builder gives too many', () => {
      const summary = summaryOf(3, () => ({
        initialValues: {},
        animations: { originX: 1, originY: 1, width: 1, height: 1 },
      }));
      manager.releaseBuilt(3);

      expect(summary).toMatchObject({ exceededLimit: 'leaves', leaves: [] });
    });

    describe('errors in a frame-driven layout animation', () => {
      const error = new Error('[Reanimated] Layout failed.');
      const fail = () => {
        throw error;
      };
      const originalFrame = globalThis.requestAnimationFrame;
      let report: jest.SpyInstance;

      beforeEach(() => {
        getAnimationTimestamp.mockReturnValue(100);
        globalThis.requestAnimationFrame = jest.fn();
        report = spyOnFatalErrors();
      });

      afterEach(() => {
        report.mockRestore();
        globalThis.requestAnimationFrame = originalFrame;
      });

      test('a direct start reports a builder error and returns false', async () => {
        expect(manager.start(17, LayoutAnimationType.LAYOUT, {}, fail)).toBe(
          false
        );
        await Promise.resolve();
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(error);
      });

      test('a cancellation reports a callback error once', async () => {
        manager.start(
          17,
          LayoutAnimationType.LAYOUT,
          {},
          makePendingConfig(jest.fn(fail))
        );
        manager.stop(17);
        manager.stop(17);
        await Promise.resolve();
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(error);
      });

      test.each(['style', 'leaf'])(
        'an error in an old %s callback lets its replacement start',
        async (part) => {
          const old = jest.fn(fail);
          const next = jest.fn();
          manager.start(17, LayoutAnimationType.LAYOUT, {}, () => ({
            initialValues: { originX: 0 },
            animations: {
              originX: withTiming(
                40,
                { duration: 300 },
                part === 'leaf' ? old : undefined
              ),
            },
            callback: part === 'style' ? old : undefined,
          }));
          summaryOf(17, makePendingConfig(next));
          const started = manager.startBuilt(
            17,
            LayoutAnimationType.LAYOUT,
            17,
            []
          );
          manager.stop(17);
          await Promise.resolve();
          expect(started).toBe(true);
          expect(next.mock.calls).toEqual([[false]]);
          expect(old).toHaveBeenCalledTimes(1);
          expect(report).toHaveBeenCalledTimes(1);
          expect(report).toHaveBeenCalledWith(error);
        }
      );
    });

    test('a builder error goes once to React Native from the frame-driven start, which fails and removes the build', async () => {
      const error = new Error('[Reanimated] builder error');
      const config = jest.fn(() => {
        throw error;
      });
      const report = spyOnFatalErrors();
      try {
        const before = manager.pendingBuildCount();
        expect(summaryOf(4, config)).toBeUndefined();
        const afterBuild = manager.pendingBuildCount();
        summaryOf(5, () => ({
          initialValues: { originX: 0 },
          animations: { originX: 40 },
        }));

        const failedStart = manager.startBuilt(
          11,
          LayoutAnimationType.LAYOUT,
          4,
          []
        );
        const start = manager.startBuilt(12, LayoutAnimationType.LAYOUT, 5, []);
        manager.stop(12);
        await Promise.resolve();

        expect(failedStart).toBe(false);
        expect(start).toBe(true);
        expect(config).toHaveBeenCalledTimes(1);
        expect(afterBuild).toBe(before + 1);
        expect(manager.pendingBuildCount()).toBe(before);
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(error);
      } finally {
        report.mockRestore();
      }
    });

    test('an error on the first frame after a delayed start cancels the animation', async () => {
      const report = spyOnFatalErrors();
      const error = new Error('[Reanimated] Replay failed.');
      const callback = jest.fn();
      const onFrame = jest
        .fn(() => false)
        .mockImplementationOnce(() => false)
        .mockImplementationOnce(() => {
          throw error;
        });
      const originalFrame = globalThis.requestAnimationFrame;
      globalThis.requestAnimationFrame = jest.fn();
      try {
        globalThis.__frameTimestamp = 100;
        summaryOf(44, () => ({
          initialValues: { originX: 0 },
          animations: {
            originX: {
              current: 0,
              onStart: jest.fn(),
              onFrame,
            } as unknown as number,
          },
          callback,
        }));
        globalThis.__frameTimestamp = 200;
        expect(manager.startBuilt(19, LayoutAnimationType.LAYOUT, 44, [])).toBe(
          false
        );
        await Promise.resolve();
        expect(report).toHaveBeenCalledWith(error);
        expect(callback.mock.calls).toEqual([[false]]);
      } finally {
        manager.stop(19);
        report.mockRestore();
        globalThis.requestAnimationFrame = originalFrame;
      }
    });

    test('the callback of a native build can be a method of the result of the builder', () => {
      class Result {
        initialValues = { originX: 0 };
        animations = { originX: withTiming(40, { duration: 300 }) };
        results: boolean[] = [];
        callback(finished: boolean) {
          this.results.push(finished);
        }
      }
      const result = new Result();
      summaryOf(6, () => result as unknown as LayoutAnimation);

      manager.finishBuilt(6, true);
      manager.releaseBuilt(6);

      expect(result.results).toEqual([true]);
    });

    test('the callback of a native build is read from the result of the builder at the end', () => {
      const result: LayoutAnimation = {
        initialValues: { originX: 0 },
        animations: { originX: withTiming(40, { duration: 300 }) },
      };
      summaryOf(7, () => result);
      const callback = jest.fn();
      result.callback = callback;

      manager.finishBuilt(7, true);
      manager.releaseBuilt(7);

      expect(callback.mock.calls).toEqual([[true]]);
    });

    test('the callback of a native build gets one result', () => {
      const callback = jest.fn();
      const config = makePendingConfig(callback);
      summaryOf(5, () => Object.freeze(config()));

      manager.finishBuilt(5, false);
      manager.finishBuilt(5, true);
      manager.releaseBuilt(5);
      manager.finishBuilt(5, true);

      expect(callback.mock.calls).toEqual([[false]]);
    });

    describe('the pending build count', () => {
      beforeEach(() => {
        getAnimationTimestamp.mockReturnValue(100);
      });

      test.each([0, 1])(
        'an error in callback %i lets the other callbacks and releases run',
        async (index) => {
          const before = manager.pendingBuildCount();
          const ids = [61, 62, 63];
          const calls: number[] = [];
          const error = new Error('[Reanimated] Test layout callback.');
          const report = spyOnFatalErrors();
          try {
            for (const id of ids) {
              const callback = jest.fn(() => {
                calls.push(id);
                if (id === ids[index]) {
                  throw error;
                }
              });
              summaryOf(id, makePendingConfig(callback));
            }
            for (const id of ids) {
              manager.finishBuilt(id, true);
            }
            manager.finishBuilt(ids[index], false);
            expect(manager.pendingBuildCount()).toBe(before + ids.length);
            expect(calls).toEqual(ids);
            await Promise.resolve();
            expect(report).toHaveBeenCalledTimes(1);
            expect(report).toHaveBeenCalledWith(error);
          } finally {
            ids.forEach((id) => manager.releaseBuilt(id));
            report.mockRestore();
          }
          expect(manager.pendingBuildCount()).toBe(before);
        }
      );

      test('a frame-driven start removes the build', () => {
        const before = manager.pendingBuildCount();
        summaryOf(40, makeConfig([]));
        const afterBuild = manager.pendingBuildCount();
        manager.startBuilt(12, LayoutAnimationType.LAYOUT, 40, []);

        expect(afterBuild).toBe(before + 1);
        expect(manager.pendingBuildCount()).toBe(before);
      });

      test('a release of a refused build removes the build', () => {
        const before = manager.pendingBuildCount();
        summaryOf(41, makeConfig([]));
        const afterBuild = manager.pendingBuildCount();
        manager.releaseBuilt(41);

        expect(afterBuild).toBe(before + 1);
        expect(manager.pendingBuildCount()).toBe(before);
      });
    });
  });

  describe('builds of entering presets', () => {
    const VALUES = {
      targetOriginX: 30,
      targetOriginY: 0,
      targetWidth: 50,
      targetHeight: 50,
      targetGlobalOriginX: 30,
      targetGlobalOriginY: 0,
      windowWidth: 400,
      windowHeight: 800,
    };
    let lastBuildId = 100;
    const leavesOf = (
      entering: (values: EntryAnimationsValues) => LayoutAnimation
    ) => {
      const buildId = ++lastBuildId;
      const summary = manager.build(
        buildId,
        VALUES,
        () => onUIRuntime(() => entering(VALUES)),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      manager.releaseBuilt(buildId);
      return summary?.leaves;
    };
    const linear = <Builder extends FadeIn | SlideInLeft>(builder: Builder) =>
      builder.duration(400).easing(Easing.linear);

    test('the initial values of a preset are the start values of its leaves', () => {
      expect(leavesOf(linear(new FadeIn()).build())).toEqual([
        {
          key: 'opacity',
          initialValue: 0,
          track: {
            kind: 'scalar',
            delayMs: 0,
            durationMs: 400,
            segments: [{ endOffset: 1, endValue: 1 }],
          },
          continuesLiveLeaf: false,
        },
      ]);
      expect(leavesOf(linear(new SlideInLeft()).build())).toEqual([
        {
          key: 'originX',
          initialValue: -370,
          track: {
            kind: 'scalar',
            delayMs: 0,
            durationMs: 400,
            segments: [{ endOffset: 1, endValue: 30 }],
          },
          continuesLiveLeaf: false,
        },
      ]);
    });

    test('each build of a preset with a random delay has the one delay that the preset resolved', () => {
      const random = jest
        .spyOn(Math, 'random')
        .mockReturnValueOnce(0.25)
        .mockReturnValue(0.75);
      const entering = linear(new FadeIn()).delay(800).randomDelay().build();

      const delays = [leavesOf(entering), leavesOf(entering)].map(
        (leaves) => leaves?.[0].track?.delayMs
      );
      random.mockRestore();

      expect(delays).toEqual([200, 200]);
    });

    test('a negative delay of a preset is no delay', () => {
      const leaves = leavesOf(linear(new FadeIn()).delay(-500).build());

      expect(leaves?.[0].track).toEqual({
        kind: 'scalar',
        delayMs: 0,
        durationMs: 400,
        segments: [{ endOffset: 1, endValue: 1 }],
      });
    });

    test('a preset with reduced motion has no track', () => {
      const withDelayWrapper = linear(new FadeIn())
        .delay(100)
        .reduceMotion(ReduceMotion.Always);
      const withoutDelayWrapper = linear(new FadeIn()).reduceMotion(
        ReduceMotion.Always
      );

      expect(leavesOf(withDelayWrapper.build())?.[0].track).toBeUndefined();
      expect(leavesOf(withoutDelayWrapper.build())?.[0].track).toBeUndefined();
    });
  });

  describe('builds of layout transitions', () => {
    const GROW: LayoutAnimationValues = {
      currentOriginX: 8,
      currentOriginY: 60,
      currentWidth: 40,
      currentHeight: 8,
      currentBorderRadius: 0,
      currentGlobalOriginX: 8,
      currentGlobalOriginY: 60,
      targetOriginX: 72,
      targetOriginY: 100,
      targetWidth: 80,
      targetHeight: 16,
      targetBorderRadius: 0,
      targetGlobalOriginX: 72,
      targetGlobalOriginY: 100,
      windowWidth: 400,
      windowHeight: 800,
    };
    const MOVE_X = {
      ...GROW,
      targetOriginY: GROW.currentOriginY,
      targetGlobalOriginY: GROW.currentGlobalOriginY,
      targetWidth: GROW.currentWidth,
      targetHeight: GROW.currentHeight,
    };
    test.each([ReduceMotion.Never, ReduceMotion.Always, ReduceMotion.System])(
      'applies %s on each start of a linear transition',
      (rule) => {
        const layout = new LinearTransition()
          .frameDriven()
          .reduceMotion(rule)
          .build();
        const previous = ReducedMotionManager.uiValue.value;
        try {
          for (const enabled of [false, true]) {
            ReducedMotionManager.uiValue.value = enabled;
            const { animations } = onUIRuntime(() => layout(MOVE_X));
            const reduceMotion =
              rule === ReduceMotion.System
                ? enabled
                : rule === ReduceMotion.Always;
            for (const leaf of Object.values(animations)) {
              expect(leaf).toHaveProperty('reduceMotion', reduceMotion);
            }
          }
        } finally {
          ReducedMotionManager.uiValue.value = previous;
        }
      }
    );

    let lastBuildId = 600;
    const summaryOf = (
      layout: (values: LayoutAnimationValues) => LayoutAnimation,
      values = GROW,
      limits = NATIVE_LIMITS
    ) => {
      const buildId = ++lastBuildId;
      const summary = manager.build(
        buildId,
        values,
        () => onUIRuntime(() => layout(values)),
        limits,
        PLATFORM_RULES,
        []
      )!;
      manager.releaseBuilt(buildId);
      return summary;
    };
    const startOf = (
      summary: ReturnType<typeof summaryOf>,
      key: 'width' | 'height'
    ) => summary.leaves.find((leaf) => leaf.key === key)?.initialValue;
    const delayedJump = (values: LayoutAnimationValues) => ({
      initialValues: {
        originX: values.currentOriginX,
        originY: values.currentOriginY,
      },
      animations: {
        originX: withDelay(
          300,
          withTiming(values.targetOriginX, { duration: 0 })
        ),
        originY: withDelay(
          300,
          withTiming(values.targetOriginY, { duration: 0 })
        ),
      },
    });

    // The Android size check before the build (`playsSizeChange`) refuses the
    // same starts as the track check only when the size tracks start at the
    // current size.
    test.each([
      ['LinearTransition', () => new LinearTransition().build()],
      [
        'LinearTransition.springify()',
        () => LinearTransition.springify().build(),
      ],
      [
        'LinearTransition.delay(300)',
        () => LinearTransition.delay(300).build(),
      ],
      ['FadingTransition', () => new FadingTransition().build()],
      ['JumpingTransition', () => new JumpingTransition().build()],
      ['SequencedTransition', () => new SequencedTransition().build()],
      [
        'SequencedTransition.reverse()',
        () => SequencedTransition.reverse().build(),
      ],
      ['CurvedTransition', () => new CurvedTransition().build()],
      ['EntryExitTransition', () => new EntryExitTransition().build()],
    ])(
      '%s starts its width and height tracks at the current size',
      (_, make) => {
        const summary = summaryOf(make());

        expect(startOf(summary, 'width')).toBe(GROW.currentWidth);
        expect(startOf(summary, 'height')).toBe(GROW.currentHeight);
      }
    );

    test.each([
      ['a delayed jump on each leaf', () => delayedJump],
      [
        'LinearTransition.delay(300).duration(0)',
        () => LinearTransition.delay(300).duration(0).build(),
      ],
    ])('%s jumps after its delay', (_, make) => {
      expect(summaryOf(make(), MOVE_X).jumpsAfterDelay).toBe(true);
    });

    test.each([
      ['FadingTransition', () => new FadingTransition().build()],
      [
        'LinearTransition.springify().delay(300) with an unchanged originY',
        () => LinearTransition.springify().delay(300).build(),
      ],
      ['LinearTransition', () => new LinearTransition().build()],
      [
        'a jump on each leaf with no delay',
        () => (values: LayoutAnimationValues) => ({
          initialValues: { originX: values.currentOriginX },
          animations: {
            originX: withTiming(values.targetOriginX, { duration: 0 }),
          },
        }),
      ],
    ])('%s does not jump after a delay', (_, make) => {
      expect(summaryOf(make(), MOVE_X).jumpsAfterDelay).toBe(false);
    });

    test('a refusal of a limit does not jump after a delay', () => {
      const summary = summaryOf(delayedJump, MOVE_X, {
        ...NATIVE_LIMITS,
        leaves: 1,
      });

      expect(summary).toMatchObject({
        exceededLimit: 'leaves',
        jumpsAfterDelay: false,
      });
    });
  });

  describe('builds of keyframes and of presets with sequences', () => {
    const VALUES = {
      targetOriginX: 30,
      targetOriginY: 60,
      targetWidth: 50,
      targetHeight: 80,
      targetGlobalOriginX: 30,
      targetGlobalOriginY: 60,
      currentOriginX: 10,
      currentOriginY: 20,
      currentWidth: 40,
      currentHeight: 70,
      currentGlobalOriginX: 10,
      currentGlobalOriginY: 20,
      windowWidth: 400,
      windowHeight: 800,
    };
    type Builder = { build: () => unknown };
    let lastBuildId = 400;
    const summaryOf = (builder: Builder) => {
      const animation = builder.build() as (
        values: typeof VALUES
      ) => LayoutAnimation;
      const buildId = ++lastBuildId;
      const summary = manager.build(
        buildId,
        VALUES,
        () => onUIRuntime(() => animation(VALUES)),
        { leaves: 6, transformOperations: 8, segments: 64 },
        PLATFORM_RULES,
        []
      );
      manager.releaseBuilt(buildId);
      return summary!;
    };
    const tracksOf = (builder: Builder) =>
      Object.fromEntries(
        summaryOf(builder).leaves.map(({ key, track }) => [
          key,
          track && {
            delayMs: track.delayMs,
            durationMs: track.durationMs,
            ends: scalarSegmentsOf(track)?.map(({ endOffset, endValue }) => [
              endOffset,
              endValue,
            ]),
          },
        ])
      );
    const keyframe = (definitions: Record<string, unknown>) =>
      new Keyframe(definitions as ConstructorParameters<typeof Keyframe>[0]);

    test('a keyframe with one point for each key is one linear segment', () => {
      expect(
        tracksOf(
          keyframe({ 0: { opacity: 0 }, 100: { opacity: 1 } }).duration(400)
        )
      ).toEqual({
        opacity: { delayMs: 0, durationMs: 400, ends: [[1, 1]] },
      });
    });

    test('a keyframe with more points is one segment for each point, and its delay is the delay of the track', () => {
      const points = () =>
        keyframe({
          0: { opacity: 0, originX: 100 },
          30: { opacity: 1 },
          100: { opacity: 0.5, originX: 30 },
        }).duration(400);
      const ends = [
        [0.3, 1],
        [1, 0.5],
      ];
      expect(tracksOf(points())).toEqual({
        opacity: { delayMs: 0, durationMs: 400, ends },
        originX: { delayMs: 0, durationMs: 400, ends: [[1, 30]] },
      });
      expect(tracksOf(points().delay(150))).toEqual({
        opacity: { delayMs: 150, durationMs: 400, ends },
        originX: { delayMs: 150, durationMs: 400, ends: [[1, 30]] },
      });
    });

    test('an easing on a point is the easing of the segments to that point', () => {
      const { leaves } = summaryOf(
        keyframe({
          0: { opacity: 0 },
          50: { opacity: 1, easing: Easing.quad },
          100: { opacity: 0, easing: Easing.bezier(0.1, 0.2, 0.3, 0.4) },
        })
      );
      expect(scalarSegmentsOf(leaves[0].track)).toEqual([
        { endOffset: 0.5, endValue: 1, cubicBezier: [1 / 3, 0, 2 / 3, 1 / 3] },
        { endOffset: 1, endValue: 0, cubicBezier: [0.1, 0.2, 0.3, 0.4] },
      ]);
    });

    test('each operation of a keyframe has a timeline of its own points', () => {
      const transformAt50 = (operations: unknown[]) =>
        keyframe({
          0: { transform: [{ scale: 0 }, { rotate: '0deg' }] },
          50: { transform: operations },
          100: { transform: [{ scale: 1 }, { rotate: '90deg' }] },
        });
      const scale = {
        kind: 'scale',
        start: 0,
        segments: [
          { endOffset: 0.5, endValue: 1.2 },
          { endOffset: 1, endValue: 1 },
        ],
      };
      const samePoints = summaryOf(
        transformAt50([{ scale: 1.2 }, { rotate: '45deg' }])
      ).leaves[0];
      expect(timelinesOf(samePoints.track)).toEqual([
        scale,
        {
          kind: 'rotate',
          start: 0,
          segments: [
            { endOffset: 0.5, endValue: Math.PI / 4 },
            { endOffset: 1, endValue: Math.PI / 2 },
          ],
        },
      ]);
      const otherPoints = summaryOf(transformAt50([{ scale: 1.2 }])).leaves[0];
      expect(otherPoints.initialValue).toEqual([
        { kind: 'scale', value: 0 },
        { kind: 'rotate', value: 0 },
      ]);
      expect(otherPoints.track).toMatchObject({ delayMs: 0, durationMs: 500 });
      expect(timelinesOf(otherPoints.track)).toEqual([
        scale,
        {
          kind: 'rotate',
          start: 0,
          segments: [{ endOffset: 1, endValue: Math.PI / 2 }],
        },
      ]);
    });

    /** For each leaf: its segment count, or why it has no track. */
    const routeOf = (builder: Builder) =>
      Object.fromEntries(
        summaryOf(builder).leaves.map(
          ({ key, track, hasPhaseOfNoDuration }) => [
            key,
            track
              ? segmentCountOf(track)
              : hasPhaseOfNoDuration
                ? 'phase of no duration'
                : 'no timing',
          ]
        )
      );

    test.each<[string, Builder, Record<string, unknown>]>([
      ['BounceIn', new BounceIn(), { transform: 8 }],
      ['BounceInDown', new BounceInDown(), { transform: 8 }],
      ['BounceOut', new BounceOut(), { transform: 8 }],
      ['ZoomOutRotate', new ZoomOutRotate(), { transform: 4 }],
      [
        'BounceIn with no duration',
        new BounceIn().duration(0),
        { transform: 'phase of no duration' },
      ],
      [
        'SequencedTransition',
        new SequencedTransition(),
        { originX: 3, originY: 3, width: 3, height: 3 },
      ],
      [
        'SequencedTransition in reverse',
        new SequencedTransition().reverse(),
        { originX: 3, originY: 3, width: 3, height: 3 },
      ],
      [
        'FadingTransition',
        new FadingTransition(),
        { opacity: 4, originX: 1, originY: 1, width: 1, height: 1 },
      ],
      [
        'JumpingTransition',
        new JumpingTransition(),
        { originX: 2, originY: 26, width: 2, height: 2 },
      ],
      [
        'EntryExitTransition',
        new EntryExitTransition(),
        {
          originX: 2,
          originY: 2,
          width: 2,
          height: 2,
          transform: 1,
          opacity: 'phase of no duration',
        },
      ],
    ])('%s: the segments of each leaf', (_, builder, route) => {
      expect(routeOf(builder)).toEqual(route);
    });

    test('the geometry leaves of FadingTransition have a delay and no duration', () => {
      expect(tracksOf(new FadingTransition().duration(400)).originX).toEqual({
        delayMs: 200,
        durationMs: 0,
        ends: [[1, 30]],
      });
    });
  });

  describe('tracks of an easing function', () => {
    type Segment = {
      endOffset: number;
      endValue: unknown;
      cubicBezier?: number[];
    };
    let lastBuildId = 200;
    const summaryOf = (
      key: string,
      initial: unknown,
      create: () => unknown,
      limits = LIMITS,
      size: { targetWidth?: number; targetHeight?: number } = {}
    ) => {
      const buildId = ++lastBuildId;
      const summary = manager.build(
        buildId,
        size,
        () =>
          ({
            initialValues: { [key]: initial },
            animations: { [key]: onUIRuntime(create) },
          }) as LayoutAnimation,
        limits,
        PLATFORM_RULES,
        []
      );
      manager.releaseBuilt(buildId);
      return summary!;
    };
    const segmentsOf = (...args: Parameters<typeof summaryOf>) =>
      scalarSegmentsOf(summaryOf(...args).leaves[0].track);
    const counted = (easing: (time: number) => number) => {
      const counter = { calls: 0 };
      return {
        counter,
        easing: (time: number) => {
          counter.calls++;
          return easing(time);
        },
      };
    };
    /** The value of a track of numbers at a part of its duration. */
    const valueAt = (start: number, segments: Segment[], time: number) => {
      let offset = 0;
      let value = start;
      for (const { endOffset, endValue, cubicBezier } of segments) {
        if (time <= endOffset) {
          const [x1, y1, x2, y2] = cubicBezier ?? [1 / 3, 1 / 3, 2 / 3, 2 / 3];
          expect([x1, x2]).toEqual([1 / 3, 2 / 3]);
          const u = (time - offset) / (endOffset - offset);
          const progress =
            3 * (1 - u) * (1 - u) * u * y1 + 3 * (1 - u) * u * u * y2 + u ** 3;
          return value + ((endValue as number) - value) * progress;
        }
        offset = endOffset;
        value = endValue as number;
      }
      return NaN;
    };

    test('the default easing is two segments that are exact', () => {
      const segments = segmentsOf('opacity', 0, () =>
        withTiming(1, { duration: 400 })
      )!;
      expect(segments).toHaveLength(2);
      expect(segments.map(({ endOffset }) => endOffset)).toEqual([0.5, 1]);
      expect(segments.map(({ endValue }) => endValue)).toEqual([0.5, 1]);
      [1 / 3, 0, 2 / 3, 1 / 3].forEach((point, index) =>
        expect(segments[0].cubicBezier![index]).toBeCloseTo(point, 12)
      );
      [1 / 3, 2 / 3, 2 / 3, 1].forEach((point, index) =>
        expect(segments[1].cubicBezier![index]).toBeCloseTo(point, 12)
      );
    });

    test.each([
      ['Easing.bounce', Easing.bounce, 0.1],
      ['Easing.out(Easing.back(1.7))', Easing.out(Easing.back(1.7)), 1e-9],
      ['Easing.elastic(2)', Easing.elastic(2), 0.1],
    ])(
      'the track of %s is the value of the frame driver at each time',
      (_, easing, tolerance) => {
        const segments = segmentsOf(
          'originX',
          20,
          () => withTiming(120, { easing }),
          { ...LIMITS, segments: 64 }
        )!;
        for (let index = 0; index <= 1000; index++) {
          const time = index / 1000;
          const difference =
            valueAt(20, segments, time) - (20 + 100 * easing(time));
          expect(Math.abs(difference)).toBeLessThanOrEqual(tolerance);
        }
      }
    );

    test('a longer travel in points gives more segments, and a value that is not in points does not', () => {
      const counts = (key: string) =>
        [100, 2500].map(
          (end) =>
            segmentsOf(key, 0, () => withTiming(end, { easing: Easing.sin }))
              ?.length
        );
      expect(counts('originX')).toEqual([2, 4]);
      expect(counts('width')).toEqual([2, 4]);
      expect(counts('opacity')).toEqual([2, 2]);
    });

    test.each([
      ['Easing.steps(4)', Easing.steps(4), 100],
      ['Easing.circle', Easing.circle, 100],
      ['Easing.exp over 251 pt', Easing.exp, 251],
    ])('%s has no track', (_, easing, end) => {
      expect(
        segmentsOf('originX', 0, () => withTiming(end, { easing }))
      ).toBeUndefined();
    });

    test('Easing.exp over 250 pt has a track', () => {
      expect(
        segmentsOf('originX', 0, () => withTiming(250, { easing: Easing.exp }))
      ).toHaveLength(4);
    });

    test('a part of an easing with no change is a segment that keeps the value of the segment before it', () => {
      const easing = (time: number) =>
        time < 0.25 ? 2 * time : time < 0.75 ? 0.5 : 2 * time - 1;
      const segments = segmentsOf('opacity', 0, () =>
        withTiming(1, { easing })
      )!;
      expect(
        segments.map(({ endOffset, endValue }) => [endOffset, endValue])
      ).toEqual([
        [0.25, 0.5],
        [0.5, 0.5],
        [0.75, 0.5],
        [1, 1],
      ]);
      expect(segments[1].cubicBezier).toBeUndefined();
      expect(segments[2].cubicBezier).toBeUndefined();
    });

    test.each([
      ['a leaf with no duration', 0, 100, 0],
      ['a leaf that does not change its value', 100, 100, 400],
    ])(
      '%s is one segment and the easing does not run',
      (_, initial, end, duration) => {
        const { counter, easing } = counted(Easing.bounce);
        const segments = segmentsOf('originX', initial, () =>
          withTiming(end, { duration, easing })
        );
        expect(segments).toEqual([{ endOffset: 1, endValue: end }]);
        expect(counter.calls).toBe(0);
      }
    );

    test('a leaf with the easing function and the tolerance of an earlier leaf uses the fit of that leaf', () => {
      const { counter, easing } = counted(Easing.sin);
      const animation = (end: number) => () => withTiming(end, { easing });
      segmentsOf('opacity', 0, animation(1));
      const callsOfFirstFit = counter.calls;
      expect(callsOfFirstFit).toBeGreaterThan(0);

      expect(segmentsOf('opacity', 0.5, animation(1))).toHaveLength(2);
      expect(segmentsOf('originX', 0, animation(250))).toHaveLength(2);
      expect(counter.calls).toBe(callsOfFirstFit);

      segmentsOf('originX', 0, animation(251));
      const callsOfSecondFit = counter.calls;
      expect(callsOfSecondFit).toBeGreaterThan(callsOfFirstFit);
      segmentsOf('originX', 0, animation(500));
      expect(counter.calls).toBe(callsOfSecondFit);
    });

    test.each([
      ['an unchanged timing', () => withTiming(1), 1],
      ['an instant timing', () => withTiming(2, { duration: 0 }), 2],
      ['a spring at rest', () => withSpring(1), 1],
    ] as const)('%s uses one segment', (_, create, endValue) => {
      const build = (segments: number) =>
        summaryOf('originX', 1, create, { ...LIMITS, segments });
      expect(scalarSegmentsOf(build(1).leaves[0].track)).toEqual([
        { endOffset: 1, endValue },
      ]);
      expect(build(0)).toMatchObject({ exceededLimit: 'segments', leaves: [] });
    });

    test('more segments than the limit give no leaves', () => {
      const withDefault = () => withTiming(1);
      const limitOf = (segments: number) => ({ ...LIMITS, segments });
      expect(summaryOf('opacity', 0, withDefault, limitOf(2))).toMatchObject({
        exceededLimit: null,
      });
      expect(summaryOf('opacity', 0, withDefault, limitOf(1))).toMatchObject({
        exceededLimit: 'segments',
        leaves: [],
      });
      expect(
        summaryOf('opacity', 0, () => withTiming(1, { easing: Easing.bounce }))
      ).toMatchObject({ exceededLimit: 'segments', leaves: [] });
    });

    const timelinesOfLeaf = (
      initial: Record<string, unknown>[],
      create: () => unknown,
      limits = LIMITS,
      size?: { targetWidth: number; targetHeight: number }
    ) =>
      timelinesOf(
        summaryOf('transform', initial, create, limits, size).leaves[0].track
      );

    test('each operation of a transform with the default easing has the two segments of that easing', () => {
      const timelines = timelinesOfLeaf(
        [{ scale: 0 }, { rotate: '0deg' }],
        () => [{ scale: withTiming(1) }, { rotate: withTiming('90deg') }]
      )!;
      expect(
        timelines.map(({ kind, start, segments }) => [
          kind,
          start,
          ...segments.map(({ endOffset, endValue }) => [endOffset, endValue]),
        ])
      ).toEqual([
        ['scale', 0, [0.5, 0.5], [1, 1]],
        ['rotate', 0, [0.5, Math.PI / 4], [1, Math.PI / 2]],
      ]);
    });

    test('each operation has the fit of its own easing function, also when the functions are two', () => {
      const shared = Easing.out(Easing.quad);
      const operations =
        (first: (time: number) => number, second: (time: number) => number) =>
        () => [
          { scale: withTiming(1, { easing: first }) },
          { translateX: withTiming(10, { easing: second }) },
        ];
      const initial = [{ scale: 0 }, { translateX: 0 }];
      const segmentCounts = (create: () => unknown) =>
        timelinesOfLeaf(initial, create, { ...LIMITS, segments: 64 })?.map(
          ({ segments }) => segments.length
        );
      expect(segmentCounts(operations(shared, shared))).toEqual([1, 1]);
      expect(
        segmentCounts(operations(shared, Easing.out(Easing.quad)))
      ).toEqual([1, 1]);
      expect(segmentCounts(operations(shared, Easing.bounce))).toEqual([1, 22]);
    });

    describe('the fit of an operation of a transform', () => {
      const LIMIT_OF_64 = { ...LIMITS, segments: 64 };
      const segmentsOfOperation = (
        kind: string,
        from: number | string,
        to: number | string,
        [targetWidth, targetHeight] = [100, 60]
      ) =>
        timelinesOfLeaf(
          [{ [kind]: from }],
          () => [{ [kind]: withTiming(to, { easing: Easing.bounce }) }],
          LIMIT_OF_64,
          { targetWidth, targetHeight }
        )?.[0].segments;
      const largestDifference = (
        segments: Segment[],
        start: number,
        end: number
      ) => {
        let largest = 0;
        for (let index = 0; index <= 2000; index++) {
          const time = index / 2000;
          const declared = start + (end - start) * Easing.bounce(time);
          largest = Math.max(
            largest,
            Math.abs(valueAt(start, segments, time) - declared)
          );
        }
        return largest;
      };

      test('a translation of 393 pt is no more than 0.25 pt from its easing function', () => {
        const segments = segmentsOfOperation('translateX', 393, 0)!;
        expect(largestDifference(segments, 393, 0)).toBeLessThanOrEqual(0.25);
      });

      test.each([
        [90, [100, 60]],
        [180, [100, 60]],
        [360, [100, 60]],
        [90, [200, 200]],
        [180, [200, 200]],
        [90, [300, 300]],
      ])(
        'a rotation of %i degrees moves no point of a view of %j pt more than 0.25 pt from its easing function',
        (degrees, size) => {
          const end = (degrees * Math.PI) / 180;
          const segments = segmentsOfOperation(
            'rotate',
            '0deg',
            `${degrees}deg`,
            size
          )!;
          const lever = Math.hypot(size[0], size[1]) / 2;
          expect(
            largestDifference(segments, 0, end) * lever
          ).toBeLessThanOrEqual(0.25);
        }
      );

      test.each([
        [720, [100, 60]],
        [360, [200, 200]],
        [180, [300, 300]],
        [360, [300, 300]],
      ])(
        'a rotation of %i degrees with Easing.bounce on a view of %j pt has no fit and no track',
        (degrees, size) => {
          expect(
            segmentsOfOperation('rotate', '0deg', `${degrees}deg`, size)
          ).toBeUndefined();
        }
      );

      test('a rotation of a view with no size and a scale have the fit of a value with no unit', () => {
        const pieces = (kind: string, from: number | string, to: number) =>
          segmentsOfOperation(kind, from, to, [0, 0])?.length;
        const ofOpacity = segmentsOf(
          'opacity',
          0,
          () => withTiming(1, { easing: Easing.bounce }),
          LIMIT_OF_64
        )?.length;
        expect(pieces('rotate', 0, 2 * Math.PI)).toBe(ofOpacity);
        expect(pieces('scale', 1, 400)).toBe(ofOpacity);
      });

      test('each operation of one leaf has the fit of its own span', () => {
        const [scale, translateX] = timelinesOfLeaf(
          [{ scale: 0 }, { translateX: 393 }],
          () => [
            { scale: withTiming(1, { easing: Easing.bounce }) },
            { translateX: withTiming(0, { easing: Easing.bounce }) },
          ],
          LIMIT_OF_64
        )!;
        expect(scale.segments).toHaveLength(
          segmentsOfOperation('scale', 0, 1)!.length
        );
        expect(translateX.segments.map(({ endOffset }) => endOffset)).toEqual(
          segmentsOfOperation('translateX', 393, 0)!.map(
            ({ endOffset }) => endOffset
          )
        );
        expect(translateX.segments.length).toBeGreaterThan(
          scale.segments.length
        );
      });
    });
  });

  describe('tracks of a sequence', () => {
    let lastBuildId = 300;
    const LIMIT_OF_64 = { ...LIMITS, segments: 64 };
    const leafOf = (
      key: string,
      initial: unknown,
      create: () => unknown,
      limits = LIMIT_OF_64
    ) => {
      const buildId = ++lastBuildId;
      const summary = manager.build(
        buildId,
        {},
        () =>
          ({
            initialValues: { [key]: initial },
            animations: { [key]: onUIRuntime(create) },
          }) as LayoutAnimation,
        limits,
        PLATFORM_RULES,
        []
      );
      manager.releaseBuilt(buildId);
      return { ...summary!, ...summary!.leaves[0] };
    };
    const part = (toValue: number | string, duration: number) =>
      withTiming(toValue, { duration, easing: Easing.linear });

    test('each linear part is one segment from the end value of the part before it', () => {
      const { initialValue, track } = leafOf('originX', 20, () =>
        withSequence(part(120, 200), part(60, 300))
      );
      expect(initialValue).toBe(20);
      expect(track).toEqual({
        kind: 'scalar',
        delayMs: 0,
        durationMs: 500,
        segments: [
          { endOffset: 0.4, endValue: 120 },
          { endOffset: 1, endValue: 60 },
        ],
      });
    });

    test('the first holds are the delay, and a later hold is a segment that keeps the value', () => {
      const { track } = leafOf('originX', 20, () =>
        withDelay(
          90,
          withSequence(part(120, 200), withDelay(100, part(60, 200)))
        )
      );
      expect(track).toEqual({
        kind: 'scalar',
        delayMs: 90,
        durationMs: 500,
        segments: [
          { endOffset: 0.4, endValue: 120 },
          { endOffset: 0.6, endValue: 120 },
          { endOffset: 1, endValue: 60 },
        ],
      });
    });

    test('a first part with no duration before a delayed part gives its value to the start, and the hold is the delay', () => {
      const { initialValue, track, hasPhaseOfNoDuration } = leafOf(
        'originX',
        20,
        () => withSequence(part(50, 0), withDelay(100, part(100, 100)))
      );
      expect(initialValue).toBe(50);
      expect(hasPhaseOfNoDuration).toBeUndefined();
      expect(track).toEqual({
        kind: 'scalar',
        delayMs: 100,
        durationMs: 100,
        segments: [{ endOffset: 1, endValue: 100 }],
      });
    });

    test('each part with an easing function has the pieces of its fit in its part of the time', () => {
      const { track } = leafOf('opacity', 0, () =>
        withSequence(
          withTiming(1, { duration: 300 }),
          withTiming(0.5, { duration: 100 })
        )
      );
      const segments = scalarSegmentsOf(track) as {
        endOffset: number;
        endValue: number;
        cubicBezier: number[];
      }[];
      expect(segments.map(({ endOffset }) => endOffset)).toEqual([
        0.375, 0.75, 0.875, 1,
      ]);
      expect(segments.map(({ endValue }) => endValue)).toEqual([
        0.5, 1, 0.75, 0.5,
      ]);
      const easeIn = [1 / 3, 0, 2 / 3, 1 / 3];
      const easeOut = [1 / 3, 2 / 3, 2 / 3, 1];
      [easeIn, easeOut, easeIn, easeOut].forEach((controlPoints, index) =>
        controlPoints.forEach((point, pointIndex) =>
          expect(segments[index].cubicBezier[pointIndex]).toBeCloseTo(point, 12)
        )
      );
    });

    test('a part that does not change the value is one segment with no fit', () => {
      const { track } = leafOf('opacity', 1, () =>
        withSequence(
          withTiming(1, { duration: 300, easing: Easing.bounce }),
          withTiming(0, { duration: 100 })
        )
      );
      expect(scalarSegmentsOf(track)).toHaveLength(3);
      expect(scalarSegmentsOf(track)?.[0]).toEqual({
        endOffset: 0.75,
        endValue: 1,
      });
    });

    test('the fit of a part has the tolerance of the travel of that part', () => {
      const segmentsOf = (firstEnd: number) =>
        scalarSegmentsOf(
          leafOf('originX', 0, () =>
            withSequence(
              withTiming(firstEnd, { easing: Easing.sin }),
              withTiming(firstEnd + 100, { easing: Easing.sin })
            )
          ).track
        )!;
      const short = segmentsOf(100);
      const long = segmentsOf(4000);
      expect(long.length).toBeGreaterThan(short.length);
      const piecesOfSecondPart = (segments: typeof short) =>
        segments.filter(({ endOffset }) => endOffset > 0.5).length;
      expect(piecesOfSecondPart(long)).toBe(piecesOfSecondPart(short));
    });

    test('a first part with no duration gives its value to the start', () => {
      const { initialValue, track } = leafOf('originX', 20, () =>
        withSequence(part(50, 0), part(100, 100))
      );
      expect(initialValue).toBe(50);
      expect(track).toEqual({
        kind: 'scalar',
        delayMs: 0,
        durationMs: 100,
        segments: [{ endOffset: 1, endValue: 100 }],
      });
    });

    test.each([
      [
        'in the middle',
        () => withSequence(part(120, 100), part(50, 0), part(90, 100)),
      ],
      [
        'in the middle that keeps the value',
        () => withSequence(part(120, 100), part(120, 0), part(90, 100)),
      ],
      ['at the end', () => withSequence(part(120, 100), part(50, 0))],
      [
        'after a delay and before a part',
        () => withDelay(10, withSequence(part(50, 0), part(100, 100))),
      ],
      [
        'after a first part with no duration',
        () => withSequence(part(50, 0), part(60, 0), part(100, 100)),
      ],
      ['in each part', () => withSequence(part(50, 0), part(60, 0))],
      [
        'in a delay of zero of a later part',
        () => withSequence(part(120, 100), withDelay(0, part(90, 100))),
      ],
    ])('a phase with no duration %s has no track form', (_, create) => {
      const { initialValue, track, hasPhaseOfNoDuration } = leafOf(
        'originX',
        20,
        create
      );
      expect(initialValue).toBe(20);
      expect(track).toBeUndefined();
      expect(hasPhaseOfNoDuration).toBe(true);
    });

    test.each([
      ['a spring', () => withSequence(part(120, 100), withSpring(50))],
      ['a string', () => withSequence(part(120, 100), part('50px', 100))],
      [
        'an easing with no fit',
        () =>
          withSequence(
            part(120, 100),
            withTiming(50, { easing: Easing.circle })
          ),
      ],
    ])('a sequence with a part of %s has no track', (_, create) => {
      const leaf = leafOf('originX', 20, create);
      expect(leaf.track).toBeUndefined();
      expect(leaf.hasPhaseOfNoDuration).toBeUndefined();
    });

    test('the segments of a sequence count as the sum over its parts', () => {
      const parts = (count: number) => () =>
        withSequence(
          ...Array.from({ length: count }, (_, index) => withTiming(index % 2))
        );
      const limitOf8 = { ...LIMITS, segments: 8 };
      const atLimit = leafOf('opacity', 1, parts(4), limitOf8);
      expect(atLimit.exceededLimit).toBe(null);
      expect(scalarSegmentsOf(atLimit.track)).toHaveLength(8);
      expect(leafOf('opacity', 1, parts(5), limitOf8)).toMatchObject({
        exceededLimit: 'segments',
        leaves: [],
      });
    });

    describe('in a transform', () => {
      const scaleParts = () => withSequence(part(1.2, 100), part(1, 300));
      const INITIAL = [{ scale: 0 }, { rotate: '0deg' }];
      const QUARTER_TURN = Math.PI / 2;
      /** The end of each segment of each operation as a time of the track. */
      const keysOf = (track: NativeLeafTrack | undefined) =>
        timelinesOf(track)!.map(({ segments }) =>
          segments.map(({ endOffset, endValue }) => [
            Math.round(endOffset * track!.durationMs * 1e6) / 1e6,
            endValue,
          ])
        );
      const SCALE_KEYS = [
        [100, 1.2],
        [400, 1],
      ];

      test('each operation has a timeline of its own phases with offsets in the time of the track', () => {
        const { initialValue, track } = leafOf('transform', INITIAL, () => [
          { scale: scaleParts() },
          { rotate: withSequence(part('90deg', 100), part('0deg', 300)) },
        ]);
        expect(initialValue).toEqual([
          { kind: 'scale', value: 0 },
          { kind: 'rotate', value: 0 },
        ]);
        expect(track).toEqual({
          kind: 'transform',
          delayMs: 0,
          durationMs: 400,
          operations: [
            {
              kind: 'scale',
              start: 0,
              segments: [
                { endOffset: 0.25, endValue: 1.2 },
                { endOffset: 1, endValue: 1 },
              ],
            },
            {
              kind: 'rotate',
              start: 0,
              segments: [
                { endOffset: 0.25, endValue: QUARTER_TURN },
                { endOffset: 1, endValue: 0 },
              ],
            },
          ],
        });
      });

      test('an operation of a plain value has that value from the start in one segment', () => {
        const { initialValue, track } = leafOf('transform', INITIAL, () => [
          { scale: scaleParts() },
          { rotate: '45deg' },
        ]);
        expect(initialValue).toEqual([
          { kind: 'scale', value: 0 },
          { kind: 'rotate', value: Math.PI / 4 },
        ]);
        expect(timelinesOf(track)![1]).toEqual({
          kind: 'rotate',
          start: Math.PI / 4,
          segments: [{ endOffset: 1, endValue: Math.PI / 4 }],
        });
        expect(keysOf(track)[0]).toEqual(SCALE_KEYS);
      });

      test.each<[string, () => unknown, number, number[][], number[][]]>([
        [
          'other durations',
          () => withSequence(part('90deg', 200), part('0deg', 200)),
          400,
          SCALE_KEYS,
          [
            [200, QUARTER_TURN],
            [400, 0],
          ],
        ],
        [
          'one timing',
          () => part('90deg', 400),
          400,
          SCALE_KEYS,
          [[400, QUARTER_TURN]],
        ],
        [
          'another easing',
          () =>
            withSequence(
              withTiming('90deg', { duration: 100 }),
              part('0deg', 300)
            ),
          400,
          SCALE_KEYS,
          [
            [50, QUARTER_TURN / 2],
            [100, QUARTER_TURN],
            [400, 0],
          ],
        ],
        [
          'a hold',
          () =>
            withSequence(part('90deg', 100), withDelay(100, part('0deg', 200))),
          400,
          SCALE_KEYS,
          [
            [100, QUARTER_TURN],
            [200, QUARTER_TURN],
            [400, 0],
          ],
        ],
        [
          'a delay, which the operation holds its start value for',
          () =>
            withDelay(10, withSequence(part('90deg', 100), part('0deg', 300))),
          410,
          [...SCALE_KEYS, [410, 1]],
          [
            [10, 0],
            [110, QUARTER_TURN],
            [410, 0],
          ],
        ],
        [
          'a shorter time, after which the operation holds its end value',
          () => part('90deg', 150),
          400,
          SCALE_KEYS,
          [
            [150, QUARTER_TURN],
            [400, QUARTER_TURN],
          ],
        ],
      ])(
        'an operation with %s has its own timeline in the track of the leaf',
        (_, rotate, durationMs, scaleKeys, rotateKeys) => {
          const { initialValue, track } = leafOf('transform', INITIAL, () => [
            { scale: scaleParts() },
            { rotate: rotate() },
          ]);
          expect(initialValue).toEqual([
            { kind: 'scale', value: 0 },
            { kind: 'rotate', value: 0 },
          ]);
          expect(track).toMatchObject({ delayMs: 0, durationMs });
          const [scaleShown, rotateShown] = keysOf(track);
          expect(scaleShown).toEqual(scaleKeys);
          expect(rotateShown).toHaveLength(rotateKeys.length);
          rotateShown.forEach(([time, value], index) => {
            expect(time).toBeCloseTo(rotateKeys[index][0], 6);
            expect(value).toBeCloseTo(rotateKeys[index][1], 12);
          });
        }
      );

      test('the delay of the track is the least delay of its operations', () => {
        const delayed = (delay: number, animation: unknown) =>
          withDelay(delay, animation as number);
        const { track } = leafOf('transform', INITIAL, () => [
          { scale: delayed(80, scaleParts()) },
          { rotate: delayed(30, part('90deg', 100)) },
        ]);
        expect(track).toMatchObject({ delayMs: 30, durationMs: 450 });
        expect(keysOf(track)).toEqual([
          [
            [50, 0],
            [150, 1.2],
            [450, 1],
          ],
          [
            [100, QUARTER_TURN],
            [450, QUARTER_TURN],
          ],
        ]);
      });

      const HOURS = 3_600_000;
      test.each([
        ['100 ms', 100],
        ['3000 hours', 3000 * HOURS],
      ])(
        'an operation of seven parts and an operation of one part of %s end at one time, with no hold: their ends differ by the rounding of a sum',
        (_, wholeMs) => {
          const sevenths = Array.from({ length: 7 }, (_part, index) =>
            part(index % 2, wholeMs / 7)
          );
          const { track } = leafOf('transform', INITIAL, () => [
            { scale: withSequence(...sevenths) },
            { rotate: part('90deg', wholeMs) },
          ]);
          const [scale, rotate] = timelinesOf(track)!;
          expect(track!.durationMs).not.toBe(wholeMs);
          expect(scale.segments).toHaveLength(7);
          expect(rotate.segments).toEqual([
            { endOffset: 1, endValue: QUARTER_TURN },
          ]);
        }
      );

      test('operations whose delays differ by the rounding of a sum start at one time, with no hold', () => {
        const { track } = leafOf('transform', INITIAL, () => [
          { scale: withDelay(0.1, withDelay(0.2, part(1, 100))) },
          { rotate: withDelay(0.3, part('90deg', 100)) },
        ]);
        expect(track!.delayMs).toBe(0.3);
        expect(timelinesOf(track)!.map(({ segments }) => segments)).toEqual([
          [{ endOffset: 1, endValue: 1 }],
          [{ endOffset: 1, endValue: QUARTER_TURN }],
        ]);
      });

      test.each([
        ['100 ms', 100],
        ['3000 hours', 3000 * HOURS],
      ])(
        'an operation that ends 0.001 ms before the end of a track of %s holds its end value for that time',
        (_, wholeMs) => {
          const { track } = leafOf('transform', INITIAL, () => [
            { scale: part(1, wholeMs + 0.001) },
            { rotate: part('90deg', wholeMs) },
          ]);
          const [scale, rotate] = timelinesOf(track)!;
          expect(scale.segments).toHaveLength(1);
          expect(rotate.segments).toEqual([
            { endOffset: wholeMs / (wholeMs + 0.001), endValue: QUARTER_TURN },
            { endOffset: 1, endValue: QUARTER_TURN },
          ]);
        }
      );

      test('a part with another unit than the initial value has no native value', () => {
        const leaf = leafOf('transform', INITIAL, () => [
          { scale: scaleParts() },
          { rotate: withSequence(part('90deg', 100), part('1rad', 300)) },
        ]);
        expect(leaf.initialValue).toBeUndefined();
        expect(leaf.track).toBeUndefined();
      });

      test.each<[string, () => unknown]>([
        [
          'in the phases of each operation',
          () => withSequence(part('90deg', 100), part('0deg', 0)),
        ],
        ['in the phases of one operation', () => part('90deg', 400)],
      ])('a phase with no duration %s has no track form', (_, rotate) => {
        const leaf = leafOf('transform', INITIAL, () => [
          { scale: withSequence(part(1.2, 100), part(1, 0)) },
          { rotate: rotate() },
        ]);
        expect(leaf.track).toBeUndefined();
        expect(leaf.hasPhaseOfNoDuration).toBe(true);
      });

      test('an operation with no duration after a delay has no track form beside an operation with a duration', () => {
        const leaf = leafOf('transform', INITIAL, () => [
          { scale: scaleParts() },
          { rotate: withDelay(100, part('90deg', 0)) },
        ]);
        expect(leaf.track).toBeUndefined();
        expect(leaf.hasPhaseOfNoDuration).toBe(true);
      });

      test('operations with no duration after one delay have a track with no duration', () => {
        const { initialValue, track } = leafOf('transform', INITIAL, () => [
          { scale: withDelay(100, part(1, 0)) },
          { rotate: withDelay(100, part('90deg', 0)) },
        ]);
        expect(initialValue).toEqual([
          { kind: 'scale', value: 0 },
          { kind: 'rotate', value: 0 },
        ]);
        expect(track).toEqual({
          kind: 'transform',
          delayMs: 100,
          durationMs: 0,
          operations: [
            {
              kind: 'scale',
              start: 0,
              segments: [{ endOffset: 1, endValue: 1 }],
            },
            {
              kind: 'rotate',
              start: 0,
              segments: [{ endOffset: 1, endValue: QUARTER_TURN }],
            },
          ],
        });
      });

      describe('the segment budget of a transform', () => {
        const bounce = (toValue: number | string, duration = 400) =>
          withTiming(toValue, { duration, easing: Easing.bounce });
        const limitOf = (segments: number) => ({ ...LIMITS, segments });
        const BOUNCE_PIECES = 22;
        const FOUR_INITIAL = [
          { translateX: 0 },
          { translateY: 0 },
          { scale: 0.5 },
          { rotate: '0deg' },
        ];
        const fourOperations = () => [
          { translateX: bounce(100) },
          { translateY: bounce(40) },
          { scale: bounce(1) },
          { rotate: bounce('90deg') },
        ];
        /** The rotation ends 100 ms before the scale and holds its end value. */
        const withHold = () => [
          { scale: withTiming(1, { duration: 400 }) },
          { rotate: bounce('90deg', 300) },
        ];
        const eased = (
          toValue: number | string,
          easing: EasingFunction,
          duration = 400
        ) => withTiming(toValue, { duration, easing });
        const IN_OUT_BOUNCE_PIECES = 38;
        const IN_OUT_BOUNCE = Easing.inOut(Easing.bounce);
        /**
         * 38, 22, 2, and 2 segments, and one hold segment more when the
         * rotation ends before the others.
         */
        const atTheCap = (rotationMs: number) => () => [
          { translateX: eased(100, IN_OUT_BOUNCE) },
          { translateY: bounce(40) },
          { scale: withTiming(1, { duration: 400 }) },
          { rotate: withTiming('90deg', { duration: rotationMs }) },
        ];
        const countsOf = (track: NativeLeafTrack | undefined) =>
          timelinesOf(track)!.map(({ segments }) => segments.length);
        const REFUSED = { exceededLimit: 'segments', leaves: [] };

        test('four operations of 22 segments pass at a limit of 88: the count is the sum of the operation timelines', () => {
          const atLimit = leafOf(
            'transform',
            FOUR_INITIAL,
            fourOperations,
            limitOf(4 * BOUNCE_PIECES)
          );
          expect(atLimit.exceededLimit).toBe(null);
          expect(countsOf(atLimit.track)).toEqual([22, 22, 22, 22]);
        });

        test('one segment more than the limit gives no leaves, which the native route reports as ResourceLimit', () => {
          expect(
            leafOf(
              'transform',
              FOUR_INITIAL,
              fourOperations,
              limitOf(4 * BOUNCE_PIECES - 1)
            )
          ).toMatchObject(REFUSED);
        });

        test('four operations with Easing.bounce have 88 segments and are frame-driven with ResourceLimit at the limit of 64', () => {
          expect(
            leafOf('transform', FOUR_INITIAL, fourOperations)
          ).toMatchObject(REFUSED);
        });

        test('three operations with Easing.bounce have 66 segments and are frame-driven with ResourceLimit at the limit of 64', () => {
          expect(
            leafOf('transform', FOUR_INITIAL.slice(1), () =>
              fourOperations().slice(1)
            )
          ).toMatchObject(REFUSED);
        });

        test('a sum of 64 segments passes at the limit of 64', () => {
          const atLimit = leafOf('transform', FOUR_INITIAL, atTheCap(400));
          expect(atLimit.exceededLimit).toBe(null);
          expect(countsOf(atLimit.track)).toEqual([
            IN_OUT_BOUNCE_PIECES,
            BOUNCE_PIECES,
            2,
            2,
          ]);
        });

        test('a hold segment that makes the sum 65 gives no leaves at the limit of 64', () => {
          expect(
            leafOf('transform', FOUR_INITIAL, atTheCap(300))
          ).toMatchObject(REFUSED);
          expect(
            countsOf(
              leafOf('transform', FOUR_INITIAL, atTheCap(300), limitOf(65))
                .track
            )
          ).toEqual([IN_OUT_BOUNCE_PIECES, BOUNCE_PIECES, 2, 3]);
        });

        test('a transform with no operation takes one segment', () => {
          expect(leafOf('transform', [], () => [], limitOf(0))).toMatchObject(
            REFUSED
          );
          const atLimit = leafOf('transform', [], () => [], limitOf(1));
          expect(atLimit.exceededLimit).toBe(null);
          expect(segmentCountOf(atLimit.track!)).toBe(1);
        });

        test('the hold segment of an operation timeline counts', () => {
          expect(
            leafOf('transform', INITIAL, withHold, limitOf(BOUNCE_PIECES + 2))
          ).toMatchObject(REFUSED);
          const atLimit = leafOf(
            'transform',
            INITIAL,
            withHold,
            limitOf(BOUNCE_PIECES + 3)
          );
          expect(atLimit.exceededLimit).toBe(null);
          expect(countsOf(atLimit.track)).toEqual([2, BOUNCE_PIECES + 1]);
        });
      });
    });

    describe('the segment budget of a build', () => {
      const LIMIT = LIMIT_OF_64.segments;
      const REFUSED = { exceededLimit: 'segments', leaves: [] };
      /**
       * Changing phases of one segment each, with an easing that counts its
       * calls.
       */
      const countedPhases = (count: number, durationMs = 10) => {
        const calls: number[] = new Array(count).fill(0);
        const phases = () =>
          Array.from({ length: count }, (_, index) =>
            withTiming((index + 1) % 2, {
              duration: durationMs,
              easing: (time: number) => {
                calls[index]++;
                return time;
              },
            })
          );
        return { calls, phases };
      };
      const sum = (calls: number[]) =>
        calls.reduce((total, each) => total + each, 0);
      const summaryOfLeaves = (
        initialValues: Record<string, unknown>,
        create: () => Record<string, unknown>
      ) => {
        const buildId = ++lastBuildId;
        const summary = manager.build(
          buildId,
          {},
          () =>
            ({
              initialValues,
              animations: onUIRuntime(create),
            }) as LayoutAnimation,
          LIMIT_OF_64,
          PLATFORM_RULES,
          []
        );
        manager.releaseBuilt(buildId);
        return summary!;
      };

      test.each([LIMIT + 1, 1000])(
        'a sequence of %i changing phases fits no easing',
        (count) => {
          const { calls, phases } = countedPhases(count);
          const builder = jest.fn(() => withSequence(...phases()));
          expect(leafOf('opacity', 0, builder)).toMatchObject(REFUSED);
          expect(builder).toHaveBeenCalledTimes(1);
          expect(sum(calls)).toBe(0);
        }
      );

      test('a sequence of 64 phases of one segment each keeps its track', () => {
        const { calls, phases } = countedPhases(LIMIT);
        const { exceededLimit, track } = leafOf('opacity', 0, () =>
          withSequence(...phases())
        );
        expect(exceededLimit).toBe(null);
        expect(scalarSegmentsOf(track)).toHaveLength(LIMIT);
        expect(calls.every((each) => each > 0)).toBe(true);
      });

      test('a delay takes no segment and a later hold takes one', () => {
        const delayed = countedPhases(LIMIT);
        expect(
          leafOf('opacity', 0, () =>
            withDelay(100, withSequence(...delayed.phases()))
          ).exceededLimit
        ).toBe(null);
        const held = countedPhases(LIMIT);
        expect(
          leafOf('opacity', 0, () => {
            const [first, ...rest] = held.phases();
            return withSequence(
              first,
              withDelay(100, rest[0]),
              ...rest.slice(1)
            );
          })
        ).toMatchObject(REFUSED);
        expect(sum(held.calls)).toBe(0);
      });

      test('a leaf after leaves that take the budget fits no easing', () => {
        const first = countedPhases(LIMIT - 4);
        const second = countedPhases(5);
        expect(
          summaryOfLeaves({ opacity: 0, originX: 0 }, () => ({
            opacity: withSequence(...first.phases()),
            originX: withSequence(...second.phases()),
          }))
        ).toMatchObject(REFUSED);
        expect(sum(second.calls)).toBe(0);
      });

      test.each([
        ['a jump', () => withTiming(100, { duration: 0 })],
        ['a spring', () => withSpring(100)],
      ])('%s takes one segment', (_, create) => {
        const fits = countedPhases(LIMIT - 1);
        const summary = summaryOfLeaves({ originX: 0, opacity: 0 }, () => ({
          originX: create(),
          opacity: withSequence(...fits.phases()),
        }));
        expect(summary.exceededLimit).toBe(null);
        expect(
          summary.leaves.map(({ track }) => scalarSegmentsOf(track)?.length)
        ).toEqual([1, LIMIT - 1]);
        const over = countedPhases(LIMIT);
        expect(
          summaryOfLeaves({ originX: 0, opacity: 0 }, () => ({
            originX: create(),
            opacity: withSequence(...over.phases()),
          }))
        ).toMatchObject(REFUSED);
        expect(sum(over.calls)).toBe(0);
      });

      test.each([
        ['an easing with no fit', 10, (time: number) => time / 2],
        ['no duration', 0, Easing.linear],
      ])(
        'a leaf with no track because a phase has %s takes no segment',
        (_, duration, easing) => {
          const absent = countedPhases(LIMIT - 1);
          const full = countedPhases(LIMIT);
          const summary = summaryOfLeaves({ opacity: 0, originX: 0 }, () => ({
            opacity: withSequence(
              ...absent.phases(),
              withTiming(5, { duration, easing })
            ),
            originX: withSequence(...full.phases()),
          }));
          expect(summary.exceededLimit).toBe(null);
          expect(
            summary.leaves.map(({ track }) => scalarSegmentsOf(track)?.length)
          ).toEqual([undefined, LIMIT]);
        }
      );

      test.each([1, 32])(
        'a transform reserves all %i phases of its second operation before fitting the first',
        (secondCount) => {
          const fitsOf = (total: number) => {
            const firstCount = total - secondCount;
            const first = countedPhases(firstCount, secondCount * 10);
            const second = countedPhases(secondCount, firstCount * 10);
            const summary = leafOf(
              'transform',
              [{ translateX: 0 }, { translateY: 0 }],
              () => [
                { translateX: withSequence(...first.phases()) },
                { translateY: withSequence(...second.phases()) },
              ]
            );
            return { summary, calls: sum(first.calls) + sum(second.calls) };
          };
          const atLimit = fitsOf(LIMIT);
          expect(atLimit.summary.exceededLimit).toBe(null);
          expect(
            timelinesOf(atLimit.summary.track)!.map(
              ({ segments }) => segments.length
            )
          ).toEqual([LIMIT - secondCount, secondCount]);
          const over = fitsOf(LIMIT + 1);
          expect(over.summary).toMatchObject(REFUSED);
          expect(over.calls).toBe(0);
        }
      );

      test('a hold that aligns two operations counts before the first fit', () => {
        const first = countedPhases(LIMIT - 1);
        const summary = leafOf(
          'transform',
          [{ translateX: 0 }, { translateY: 0 }],
          () => [
            { translateX: withSequence(...first.phases()) },
            { translateY: withTiming(1, { duration: 10 }) },
          ]
        );
        expect(summary).toMatchObject(REFUSED);
        expect(sum(first.calls)).toBe(0);
      });

      test('a refused build keeps the builder result for its frame-driven start', () => {
        const TAG = 31;
        getAnimationTimestamp.mockReturnValue(100);
        const { phases } = countedPhases(LIMIT + 1);
        let timings: AnimationObject[] = [];
        const builder = jest.fn(() =>
          onUIRuntime(() => {
            timings = phases() as unknown as AnimationObject[];
            return {
              initialValues: { opacity: 0 },
              animations: {
                opacity: withSequence(...(timings as unknown as number[])),
              },
            } as LayoutAnimation;
          })
        );
        const buildId = ++lastBuildId;
        const summary = manager.build(
          buildId,
          {},
          builder,
          LIMIT_OF_64,
          PLATFORM_RULES,
          []
        );
        const started = manager.startBuilt(
          TAG,
          LayoutAnimationType.LAYOUT,
          buildId,
          []
        );
        manager.stop(TAG);
        expect(summary).toMatchObject(REFUSED);
        expect(started).toBe(true);
        expect(builder).toHaveBeenCalledTimes(1);
        expect(timings[0].startTime).toBe(100);
      });
    });

    describe('against the frame driver', () => {
      /** The value of a track of numbers at a time from the start of its leaf. */
      const trackValueAt = (
        start: number,
        track: NativeLeafTrack,
        elapsed: number
      ) => {
        const { delayMs, durationMs } = track;
        const time = Math.min(1, Math.max(0, (elapsed - delayMs) / durationMs));
        let offset = 0;
        let value = start;
        for (const { endOffset, endValue, cubicBezier } of scalarSegmentsOf(
          track
        )!) {
          if (time <= endOffset) {
            const [, y1, , y2] = cubicBezier ?? [1 / 3, 1 / 3, 2 / 3, 2 / 3];
            const u = (time - offset) / (endOffset - offset);
            const progress =
              3 * (1 - u) * (1 - u) * u * y1 +
              3 * (1 - u) * u * u * y2 +
              u ** 3;
            return value + ((endValue as number) - value) * progress;
          }
          offset = endOffset;
          value = endValue as number;
        }
        return NaN;
      };
      const eased = (
        toValue: number,
        duration: number,
        easing = Easing.inOut(Easing.quad)
      ) => withTiming(toValue, { duration, easing });
      const bounce = () =>
        withSequence(
          eased(1.2, 330),
          eased(0.9, 90),
          eased(1.1, 90),
          eased(1, 90)
        );

      test.each<[string, () => unknown, number[]]>([
        [
          'two parts',
          () => withSequence(eased(1, 225), eased(0.3, 310, Easing.sin)),
          [225, 535],
        ],
        ['the four parts of a bounce preset', bounce, [330, 420, 510, 600]],
        [
          'five parts',
          () =>
            withSequence(
              eased(1, 100),
              eased(0, 130, Easing.exp),
              eased(2, 55),
              eased(1, 225, Easing.out(Easing.back(1.7))),
              eased(0.5, 90)
            ),
          [100, 230, 285, 510, 600],
        ],
        [
          'a delayed part in a delay',
          () =>
            withDelay(
              40,
              withSequence(
                eased(1, 100),
                withDelay(70, eased(0, 130)),
                eased(0.5, 60)
              )
            ),
          [40, 140, 210, 340, 400],
        ],
      ])(
        '%s: the track has the value of the frame driver in each phase and around each boundary',
        (_, create, boundaries) => {
          const START = 0.25;
          const { track } = leafOf('opacity', START, create);
          const times = boundaries.flatMap((boundary, index) => [
            (boundary + (boundaries[index - 1] ?? 0)) / 2,
            boundary - 1,
            boundary,
            boundary + 1,
          ]);
          for (const elapsed of [0, ...times]) {
            const leaf = onUIRuntime(create) as AnimationObject;
            leaf.onStart(leaf, START, 1000, undefined);
            [
              ...boundaries.filter((boundary) => boundary < elapsed),
              elapsed,
            ].some((frame) => leaf.onFrame(leaf, 1000 + frame));
            expect(
              Math.abs(
                trackValueAt(START, track!, elapsed) - (leaf.current as number)
              )
            ).toBeLessThan(0.001 * 2);
          }
        }
      );
    });
  });

  describe('live leaves of native tracks', () => {
    const TAG = 20;
    const X = { buildId: 21, key: 'originX' };
    let frames: Array<(timestamp: number) => void>;
    const originalRequestAnimationFrame = globalThis.requestAnimationFrame;

    const timing = (toValue: number, duration: number) =>
      onUIRuntime(() =>
        withTiming(toValue, { duration, easing: Easing.linear })
      );
    const configOf =
      (
        initialValues: Record<string, number>,
        animations: Record<string, unknown>,
        callback?: (finished: boolean) => void
      ) =>
      (): LayoutAnimation => ({
        initialValues,
        animations: animations as Record<string, number>,
        callback,
      });
    const lastProgress = () =>
      (globalThis._notifyAboutProgress as jest.Mock).mock.calls.at(-1)[1];
    const runFrame = (timestamp: number) => {
      globalThis.__frameTimestamp = timestamp;
      frames.splice(0).forEach((frame) => frame(timestamp));
      globalThis.__frameTimestamp = undefined;
    };
    const startBatchAt = (timestamp: number) => {
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(timestamp);
    };

    beforeEach(() => {
      frames = [];
      globalThis.requestAnimationFrame = (frame) => frames.push(frame);
      // The native X: 0 to 100 in 400 ms, from the time 1000.
      startBatchAt(1000);
      manager.build(
        X.buildId,
        {},
        configOf({ originX: 0 }, { originX: timing(100, 400) }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      startBatchAt(1100);
    });

    afterEach(() => {
      manager.stop(TAG);
      manager.releaseBuilt(X.buildId);
      globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    });

    test('the capture gives the value of each live leaf at the batch time', () => {
      expect(manager.captureLiveLeaves([X])).toEqual({ originX: 25 });
    });

    describe('while the native tracks play 20 ms behind the clock', () => {
      const getNativeLayoutFrameLag = jest.fn();

      beforeEach(() => {
        getNativeLayoutFrameLag.mockReset().mockReturnValue(20);
        globalThis._getNativeLayoutFrameLag = getNativeLayoutFrameLag;
      });

      afterEach(() => {
        runFrame(1100);
        globalThis._getNativeLayoutFrameLag = undefined;
      });

      test('each capture and build of a batch uses the time that the native tracks show', () => {
        expect(manager.captureLiveLeaves([X])).toEqual({ originX: 20 });
        getNativeLayoutFrameLag.mockReturnValue(0);
        const originOf = (buildId: number) => {
          const summary = manager.build(
            buildId,
            {},
            configOf({ originX: 20 }, { originX: timing(50, 400) }),
            LIMITS,
            PLATFORM_RULES,
            [X]
          );
          manager.releaseBuilt(buildId);
          return summary!.originMs;
        };
        expect([originOf(22), originOf(23)]).toEqual([1080, 1080]);
        expect(getNativeLayoutFrameLag).toHaveBeenCalledTimes(1);
      });

      test('the next batch reads the lag again', () => {
        manager.captureLiveLeaves([X]);
        getNativeLayoutFrameLag.mockReturnValue(0);
        runFrame(1100);
        startBatchAt(1100);
        expect(manager.captureLiveLeaves([X])).toEqual({ originX: 25 });
      });

      test('a frame-driven start continues the live leaf from the value that it shows', () => {
        manager.build(
          22,
          {},
          configOf({ originY: 0 }, { originY: timing(40, 100) }),
          LIMITS,
          PLATFORM_RULES,
          [X]
        );
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 22, [X]);
        expect(lastProgress()).toEqual({ originX: 20, originY: 0 });
        runFrame(1100);
        expect(lastProgress()).toEqual({ originX: 25, originY: 8 });
      });

      test('a batch in a frame callback uses the frame timestamp with no lag', () => {
        globalThis.__frameTimestamp = 1100;
        expect(manager.captureLiveLeaves([X])).toEqual({ originX: 25 });
        expect(getNativeLayoutFrameLag).not.toHaveBeenCalled();
      });

      test('the lag does not count as the time of a blocked mount', () => {
        manager.start(
          TAG,
          LayoutAnimationType.LAYOUT,
          {},
          configOf({ originY: 0 }, { originY: timing(40, 100) })
        );
        getAnimationTimestamp.mockReturnValue(1116);
        runFrame(1100);
        expect(lastProgress()).toEqual({ originY: 8 });
      });

      test('a first frame after a blocked mount moves the start to its clock time', () => {
        manager.start(
          TAG,
          LayoutAnimationType.LAYOUT,
          {},
          configOf({ originY: 0 }, { originY: timing(40, 100) })
        );
        getAnimationTimestamp.mockReturnValue(1133);
        runFrame(1113);
        expect(lastProgress()).toEqual({ originY: 0 });
        runFrame(1158);
        expect(lastProgress()).toEqual({ originY: 10 });
      });

      describe('a native start carries the lag to its mount', () => {
        const startTimesOf = (buildId: number) => {
          const summary = manager.build(
            buildId,
            {},
            configOf({ originX: 25 }, { originX: timing(50, 400) }),
            LIMITS,
            PLATFORM_RULES,
            [X]
          );
          manager.releaseBuilt(buildId);
          return {
            originMs: summary!.originMs,
            nativeFrameLagMs: summary!.nativeFrameLagMs,
          };
        };

        test('also when the track that gave the lag stops in the batch', () => {
          manager.captureLiveLeaves([X]);
          getNativeLayoutFrameLag.mockReturnValue(0);
          const startTimes = { originMs: 1080, nativeFrameLagMs: 20 };
          expect([startTimesOf(22), startTimesOf(23)]).toEqual([
            startTimes,
            startTimes,
          ]);
        });

        test('also from a frame callback, whose timestamp has the lag already', () => {
          globalThis.__frameTimestamp = 1100;
          const startTimes = { originMs: 1100, nativeFrameLagMs: 20 };
          expect([startTimesOf(22), startTimesOf(23)]).toEqual([
            startTimes,
            startTimes,
          ]);
          expect(getNativeLayoutFrameLag).toHaveBeenCalledTimes(1);
        });

        test('also after a build in a callback of a start in the batch', () => {
          const startTimes = { originMs: 1080, nativeFrameLagMs: 20 };
          const nestedStartTimes: unknown[] = [];
          const startY = (toValue: number, callback?: () => void) =>
            manager.start(
              TAG,
              LayoutAnimationType.LAYOUT,
              {},
              configOf(
                { originY: 0 },
                { originY: timing(toValue, 100) },
                callback
              )
            );
          startY(40, () => nestedStartTimes.push(startTimesOf(22)));
          getNativeLayoutFrameLag.mockReturnValue(0);
          startY(80);
          expect(nestedStartTimes).toEqual([startTimes]);
          expect(startTimesOf(23)).toEqual(startTimes);
          expect(getNativeLayoutFrameLag).toHaveBeenCalledTimes(1);
        });

        // An error in a finalizer keeps the finalizers after it for the next frame.
        test('and reads the clock and the lag again after a frame whose finalizers did not run', () => {
          expect(startTimesOf(22)).toEqual({
            originMs: 1080,
            nativeFrameLagMs: 20,
          });
          runFrame(1100);
          getAnimationTimestamp.mockReturnValue(1117);
          getNativeLayoutFrameLag.mockReturnValue(0);
          expect(startTimesOf(23)).toEqual({
            originMs: 1117,
            nativeFrameLagMs: 0,
          });
        });

        test('and reads the lag again in the next frame callback when the finalizers did not run', () => {
          globalThis.__frameTimestamp = 1100;
          expect(startTimesOf(22)).toEqual({
            originMs: 1100,
            nativeFrameLagMs: 20,
          });
          getNativeLayoutFrameLag.mockReturnValue(0);
          globalThis.__frameTimestamp = 1117;
          expect(startTimesOf(23)).toEqual({
            originMs: 1117,
            nativeFrameLagMs: 0,
          });
        });

        test('and carries 0 on a platform with no lag', () => {
          globalThis._getNativeLayoutFrameLag = undefined;
          expect(startTimesOf(22)).toEqual({
            originMs: 1100,
            nativeFrameLagMs: 0,
          });
        });
      });
    });

    test('a new leaf with another end value replaces the live leaf', () => {
      const summary = manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: timing(50, 400) }),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary).toMatchObject({
        needsFrameDriver: false,
        leaves: [{ key: 'originX', continuesLiveLeaf: false }],
      });
    });

    test('out of a frame, a replacing leaf that starts at the captured value moves linearly for two refreshes to the live value, then plays from that value', () => {
      const summary = manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: timing(50, 400) }),
        LIMITS,
        { ...PLATFORM_RULES, replacementLeadRefreshMs: 16 },
        [X]
      );
      const record = { buildId: 22, key: 'originX' };
      const valuesAt = (timestamp: number) => {
        startBatchAt(timestamp);
        return manager.captureLiveLeaves([record]);
      };
      expect(valuesAt(1120)).toEqual({ originX: 33 });
      expect(valuesAt(1332)).toEqual({ originX: 41.5 });
      manager.releaseBuilt(22);
      expect(summary!.leaves[0]).toMatchObject({
        initialValue: 25,
        track: {
          durationMs: 432,
          segments: [
            { endOffset: 32 / 432, endValue: 33 },
            { endOffset: 1, endValue: 50 },
          ],
        },
      });
    });

    test('a replacing leaf that starts at the captured value as a 32-bit float gets the lead', () => {
      startBatchAt(1100.4);
      const summary = manager.build(
        22,
        {},
        configOf({ originX: Math.fround(25.1) }, { originX: timing(50, 400) }),
        LIMITS,
        { ...PLATFORM_RULES, replacementLeadRefreshMs: 16 },
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary!.leaves[0]).toMatchObject({ track: { durationMs: 432 } });
    });

    test('a replacing timing with no duration starts at the command', () => {
      const summary = manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: timing(50, 0) }),
        LIMITS,
        { ...PLATFORM_RULES, replacementLeadRefreshMs: 16 },
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary!.leaves[0]).toMatchObject({
        initialValue: 25,
        track: { durationMs: 0 },
      });
    });

    test('a replacing leaf with its own start value starts at the command', () => {
      const summary = manager.build(
        22,
        {},
        configOf({ originX: 0 }, { originX: timing(50, 400) }),
        LIMITS,
        { ...PLATFORM_RULES, replacementLeadRefreshMs: 16 },
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary!.leaves[0]).toMatchObject({
        initialValue: 0,
        track: { durationMs: 400 },
      });
    });

    test('the lead of a replacing leaf takes one segment before the fit', () => {
      const counter = { calls: 0 };
      const easing = (time: number) => {
        counter.calls++;
        return time;
      };
      const summaryAt = (segments: number) => {
        const summary = manager.build(
          22,
          {},
          configOf(
            { originX: 25 },
            {
              originX: onUIRuntime(() =>
                withTiming(50, { duration: 400, easing })
              ),
            }
          ),
          { ...LIMITS, segments },
          { ...PLATFORM_RULES, replacementLeadRefreshMs: 16 },
          [X]
        );
        manager.releaseBuilt(22);
        return summary!;
      };
      expect(summaryAt(1)).toMatchObject({
        exceededLimit: 'segments',
        leaves: [],
      });
      expect(counter.calls).toBe(0);
      expect(scalarSegmentsOf(summaryAt(2).leaves[0].track)).toHaveLength(2);
    });

    test('a new leaf with the same end value and timing continues the live leaf', () => {
      const summary = manager.build(
        22,
        {},
        configOf(
          { originX: 25, originY: 0 },
          { originX: timing(100, 400), originY: timing(40, 400) }
        ),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary).toMatchObject({
        needsFrameDriver: false,
        leaves: [
          { key: 'originX', continuesLiveLeaf: true },
          { key: 'originY', continuesLiveLeaf: false },
        ],
      });
    });

    test('a change to reduced motion keeps the live value and stops a new timing from continuing it', () => {
      const sameTiming = timing(100, 400);
      const uiReducedMotion = ReducedMotionManager.uiValue.value;
      try {
        ReducedMotionManager.uiValue.value = true;
        expect(manager.captureLiveLeaves([X])).toEqual({ originX: 25 });
        const summary = manager.build(
          22,
          {},
          configOf({ originX: 25 }, { originX: sameTiming }),
          LIMITS,
          PLATFORM_RULES,
          [X]
        );
        manager.releaseBuilt(22);
        expect(summary).toMatchObject({
          needsFrameDriver: true,
          leaves: [{ key: 'originX', continuesLiveLeaf: false }],
        });
      } finally {
        ReducedMotionManager.uiValue.value = uiReducedMotion;
      }
    });

    test('a new leaf with the same end value and another duration needs the frame driver', () => {
      const summary = manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: timing(100, 200) }),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary?.needsFrameDriver).toBe(true);
    });

    test('a frame-driven start keeps a live leaf that it does not replace on its timeline', () => {
      const callback = jest.fn();
      manager.build(
        22,
        {},
        configOf({ originY: 0 }, { originY: timing(40, 100) }, callback),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 22, [X]);
      expect(lastProgress()).toEqual({ originX: 25, originY: 0 });

      runFrame(1150);
      expect(lastProgress()).toEqual({ originX: 37.5, originY: 20 });
      runFrame(1300);
      expect(lastProgress()).toEqual({ originX: 75, originY: 40 });
      expect(callback).not.toHaveBeenCalled();
      runFrame(1400);
      expect(lastProgress()).toEqual({ originX: 100, originY: 40 });
      expect(callback.mock.calls).toEqual([[true]]);
    });

    test.each([
      [
        'an exit that keeps the live leaf',
        LayoutAnimationType.EXITING,
        () => configOf({ opacity: 1 }, { opacity: timing(0, 100) }),
        [85, 97.5, 110, 122.5, 160],
      ],
      [
        'an exit that replaces the live leaf',
        LayoutAnimationType.EXITING,
        () => configOf({ originX: 85 }, { originX: timing(-100, 200) }),
        [85, 38.75, -7.5, -53.75, -100],
      ],
      [
        'a layout animation that replaces the live leaf after a delay',
        LayoutAnimationType.LAYOUT,
        () =>
          configOf(
            { originX: 85 },
            {
              originX: onUIRuntime(() =>
                withDelay(100, timing(0, 100) as unknown as number)
              ),
            }
          ),
        [85, 97.5, 97.5, 48.75, 0],
      ],
    ])(
      '%s starts on the frame driver at the place on screen after a move to a new parent',
      (_, type, makeNextConfig, shownOrigins) => {
        const movedX = { ...X, offset: 60 };
        manager.build(22, {}, makeNextConfig(), LIMITS, PLATFORM_RULES, [
          movedX,
        ]);
        manager.startBuilt(TAG, type, 22, [movedX]);
        const origins = [lastProgress().originX];
        for (const timestamp of [1150, 1200, 1250, 1400]) {
          runFrame(timestamp);
          origins.push(lastProgress().originX);
        }
        expect(origins).toEqual(shownOrigins);
      }
    );

    test.each([
      ['keeps an ended leaf', [], { originX: 50, opacity: 0.5 }],
      [
        'leaves out an ended leaf that a later write replaced',
        ['opacity'],
        { originX: 50 },
      ],
    ])('a hand-over %s', (_, overwrittenKeys, progress) => {
      const callback = jest.fn();
      manager.build(
        22,
        {},
        configOf(
          { originX: 0, opacity: 1 },
          { originX: timing(100, 400), opacity: timing(0.5, 50) },
          callback
        ),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      startBatchAt(1200);
      manager.startBuilt(
        TAG,
        LayoutAnimationType.LAYOUT,
        22,
        [],
        true,
        overwrittenKeys
      );
      runFrame(1300);
      expect(lastProgress()).toEqual(progress);
      runFrame(1500);
      expect(lastProgress()).toEqual({ ...progress, originX: 100 });
      expect(callback.mock.calls).toEqual([[true]]);
    });

    test('a frame-driven start that continues a live leaf after a blocked mount keeps the timeline of the build', () => {
      manager.build(
        22,
        {},
        configOf({ originY: 0 }, { originY: timing(40, 1000) }),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 22, [X]);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValue(1700);
      runFrame(1116);
      runFrame(1750);
      expect(lastProgress()).toEqual({
        originX: 100,
        originY: expect.closeTo(40 * ((1750 - 1100) / 1000)),
      });
    });

    test('a frame-driven start with the same end value keeps the start time and takes the new duration', () => {
      manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: timing(100, 200) }),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 22, [X]);
      // 100 ms of 200 ms from the start time and the start value of the live leaf.
      expect(lastProgress()).toEqual({ originX: 50 });
      runFrame(1150);
      expect(lastProgress()).toEqual({ originX: 75 });
    });

    test('a delayed frame-driven start runs the live leaf until its delay ends', () => {
      const delayed = onUIRuntime(() =>
        withDelay(100, timing(0, 100) as unknown as number)
      );
      manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: delayed }),
        LIMITS,
        PLATFORM_RULES,
        [X]
      );
      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 22, [X]);
      expect(lastProgress()).toEqual({ originX: 25 });
      runFrame(1150);
      expect(lastProgress()).toEqual({ originX: 37.5 });
      // The new leaf starts in the frame in which its delay ends, from the value of the frame before.
      runFrame(1200);
      expect(lastProgress()).toEqual({ originX: 37.5 });
      runFrame(1250);
      expect(lastProgress()).toEqual({ originX: 18.75 });
    });

    test('a frame-driven start of a build whose delay ended plays the leaf from the end of the delay', () => {
      const delayed = onUIRuntime(() =>
        withDelay(500, timing(100, 1000) as unknown as number)
      );
      startBatchAt(2000);
      manager.build(
        23,
        {},
        configOf({ originY: 0 }, { originY: delayed }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      startBatchAt(3000);
      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 23, []);
      runFrame(3100);
      expect(lastProgress()).toEqual({ originY: 60 });
      runFrame(3500);
      expect(lastProgress()).toEqual({ originY: 100 });
    });

    test('a frame-driven start of a build whose fractional delay ended continues its timing', () => {
      const delayMs = 1000 / 3;
      for (let index = 0; index < 20; index++) {
        const origin = 2000 + index * 1234.5678;
        const delayed = onUIRuntime(() =>
          withDelay(delayMs, timing(100, 1000) as unknown as number)
        );
        startBatchAt(origin);
        manager.build(
          23,
          {},
          configOf({ originY: 0 }, { originY: delayed }),
          LIMITS,
          PLATFORM_RULES,
          []
        );
        startBatchAt(origin + delayMs + 500);
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 23, []);
        runFrame(origin + delayMs + 600);
        expect(lastProgress().originY).toBeCloseTo(60, 6);
        manager.stop(TAG);
      }
    });

    describe('a frame-driven start of a build of a spring after its origin', () => {
      const ORIGIN = 2000;
      const FRAME_MS = 1000 / 60;
      const FRAMES_AFTER_HAND_OVER = 3;
      const springConfig = () =>
        configOf(
          { originX: 0 },
          {
            originX: onUIRuntime(() =>
              withSpring(200, { stiffness: 49, damping: 14, mass: 1 })
            ),
          }
        );
      const framesFrom = (first: number) =>
        Array.from(
          { length: FRAMES_AFTER_HAND_OVER },
          (_, index) => ORIGIN + (first + index) * FRAME_MS
        );
      const valuesAt = (frameTimes: number[]) =>
        frameTimes.map((frameTime) => {
          runFrame(frameTime);
          return lastProgress().originX as number;
        });

      test('a second spring does not change the replay of a spring with a callback', () => {
        const sample = (id: number, together: boolean) => {
          startBatchAt(ORIGIN);
          const config = { stiffness: 49, damping: 14, mass: 1 };
          const originX = onUIRuntime(() => withSpring(200, config, jest.fn()));
          const style = together
            ? configOf(
                { originX: 0, originY: 0 },
                { originX, originY: onUIRuntime(() => withSpring(200, config)) }
              )
            : configOf({ originX: 0 }, { originX });
          manager.build(id, {}, style, LIMITS, PLATFORM_RULES, []);
          startBatchAt(ORIGIN + 442.5);
          manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, id, []);
          const values = valuesAt(framesFrom(27));
          manager.stop(TAG);
          return values;
        };
        const alone = sample(33, false);
        expect(alone[0]).toBeGreaterThan(0);
        expect(sample(34, true)).toEqual(alone);
      });

      test.each([
        ['on a frame time', 26 * FRAME_MS],
        ['between two frame times, at the clip of the writers suite', 442.5],
      ])(
        'a hand-over %s gives the frames of a 60 Hz frame run from the origin',
        (_, handOverMs) => {
          const firstFrame = Math.floor(handOverMs / FRAME_MS) + 1;
          startBatchAt(ORIGIN);
          manager.build(30, {}, springConfig(), LIMITS, PLATFORM_RULES, []);
          manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 30, []);
          for (let frame = 1; frame < firstFrame; frame++) {
            runFrame(ORIGIN + frame * FRAME_MS);
          }
          const frameDriven = valuesAt(framesFrom(firstFrame));
          manager.stop(TAG);

          startBatchAt(ORIGIN);
          manager.build(31, {}, springConfig(), LIMITS, PLATFORM_RULES, []);
          startBatchAt(ORIGIN + handOverMs);
          manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 31, []);
          const handedOver = valuesAt(framesFrom(firstFrame));

          handedOver.forEach((value, index) =>
            expect(value).toBeCloseTo(frameDriven[index], 9)
          );
        }
      );
    });

    test('a frame-driven start of a repeat with a callback 400 ms after its origin gives the callbacks of one frame', () => {
      const callback = jest.fn();
      const repeat = onUIRuntime(() =>
        withRepeat(
          withTiming(10, { duration: 100, easing: Easing.linear }, callback),
          3
        )
      );
      startBatchAt(2000);
      manager.build(
        32,
        {},
        configOf({ originY: 0 }, { originY: repeat }),
        LIMITS,
        PLATFORM_RULES,
        []
      );
      startBatchAt(2400);
      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 32, []);
      expect(callback.mock.calls).toEqual([[true, 10]]);
      expect(lastProgress()).toEqual({ originY: 10 });
      runFrame(2410);
      expect(callback.mock.calls).toEqual([[true, 10]]);
      expect(lastProgress()).toEqual({ originY: 1 });
    });

    describe('a plain number as a scalar leaf', () => {
      const plainConfig = (callback?: (finished: boolean) => void) =>
        configOf(
          { opacity: 0, originY: 5 },
          { opacity: timing(1, 100), originY: 30 },
          callback
        );

      test('the build gives it a track with no duration and keeps the value of the builder', () => {
        const config = plainConfig()();
        startBatchAt(2000);
        const summary = manager.build(
          24,
          {},
          () => config,
          LIMITS,
          PLATFORM_RULES,
          []
        )!;
        manager.releaseBuilt(24);
        expect(summary.leaves[1]).toEqual({
          key: 'originY',
          initialValue: 5,
          track: {
            kind: 'scalar',
            delayMs: 0,
            durationMs: 0,
            segments: [{ endOffset: 1, endValue: 30 }],
          },
          continuesLiveLeaf: false,
        });
        expect(config.animations.originY).toBe(30);
      });

      test('a plain string has no track', () => {
        startBatchAt(2000);
        const summary = manager.build(
          24,
          {},
          configOf({ originY: 5 }, { originY: '30%' }),
          LIMITS,
          PLATFORM_RULES,
          []
        )!;
        manager.releaseBuilt(24);
        expect(summary.leaves[0].track).toBeUndefined();
      });

      test('the frame-driven start of the build shows the values of a start with no build in the first frame and at the end', () => {
        const TWIN_TAG = 25;
        const shown = (tag: number) => ({
          ...(globalThis._notifyAboutProgress as jest.Mock).mock.calls
            .filter(([progressTag]) => progressTag === tag)
            .at(-1)[1],
        });
        const rows: Record<string, number>[][] = [];
        const readRow = () => rows.push([shown(TAG), shown(TWIN_TAG)]);
        const callback = jest.fn();
        const twinCallback = jest.fn();
        startBatchAt(2000);
        manager.build(
          24,
          {},
          plainConfig(callback),
          LIMITS,
          PLATFORM_RULES,
          []
        );
        manager.startBuilt(TAG, LayoutAnimationType.ENTERING, 24, []);
        manager.start(
          TWIN_TAG,
          LayoutAnimationType.ENTERING,
          {},
          plainConfig(twinCallback)
        );
        readRow();
        runFrame(2050);
        readRow();
        runFrame(2100);
        readRow();

        expect(rows.map(([native]) => native)).toEqual([
          { opacity: 0, originY: 30 },
          { opacity: 0.5, originY: 30 },
          { opacity: 1, originY: 30 },
        ]);
        rows.forEach(([native, twin]) => expect(native).toEqual(twin));
        expect(callback.mock.calls).toEqual([[true]]);
        expect(twinCallback.mock.calls).toEqual([[true]]);
        manager.stop(TWIN_TAG);
      });
    });

    describe('a frame-driven start of a build of a sequence', () => {
      const S = { buildId: 26, key: 'originY' };
      const sequence = (lastEnd: number) =>
        onUIRuntime(() =>
          withSequence(
            timing(100, 200) as unknown as number,
            timing(40, 200) as unknown as number,
            timing(lastEnd, 200) as unknown as number
          )
        );
      const startAt = (time: number, lastEnd: number, captureTime?: number) => {
        const callback = jest.fn();
        startBatchAt(2000);
        manager.build(
          S.buildId,
          {},
          configOf({ originY: 0 }, { originY: sequence(lastEnd) }, callback),
          LIMITS,
          PLATFORM_RULES,
          []
        );
        if (captureTime !== undefined) {
          startBatchAt(2000 + captureTime);
          manager.captureLiveLeaves([S]);
        }
        startBatchAt(2000 + time);
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, S.buildId, []);
        return callback;
      };

      test.each([
        [100, 50],
        [199, 99.5],
        [200, 100],
        [202, 99.4],
        [300, 70],
        [500, 70],
      ])('at %i ms its first frame shows the declared value', (time, value) => {
        startAt(time - 1, 100);
        runFrame(2000 + time);
        expect(lastProgress().originY).toBeCloseTo(value, 9);
        manager.stop(TAG);
      });

      test('it has the later boundaries at the first frame after each declared end, and one callback', () => {
        const callback = startAt(250, 100);
        runFrame(2390);
        expect(lastProgress().originY).toBeCloseTo(43, 9);
        runFrame(2410);
        expect(lastProgress()).toEqual({ originY: 40 });
        runFrame(2510);
        expect(lastProgress()).toEqual({ originY: 70 });
        runFrame(2610);
        expect(lastProgress()).toEqual({ originY: 100 });
        expect(callback.mock.calls).toEqual([[true]]);
      });

      test.each([40, 100])(
        'after a capture in the last part, with the last end value %i, it shows the declared value',
        (lastEnd) => {
          const callback = startAt(500, lastEnd, 450);
          runFrame(2550);
          expect(lastProgress().originY).toBeCloseTo(
            40 + ((lastEnd - 40) * 3) / 4,
            9
          );
          runFrame(2600);
          expect(lastProgress()).toEqual({ originY: lastEnd });
          expect(callback.mock.calls).toEqual([[true]]);
        }
      );
    });

    describe('a live sequence leaf whose key is absent from a new build', () => {
      const S = { buildId: 27, key: 'originX' };
      const NEXT = 28;
      const FRAMES = [50, 100, 200, 250, 400, 450];
      const sequenceConfig = () =>
        configOf(
          { originX: 0 },
          {
            originX: onUIRuntime(() =>
              withSequence(
                timing(100, 200) as unknown as number,
                timing(40, 200) as unknown as number
              )
            ),
          }
        );
      const nextConfig = () =>
        configOf({ originY: 0 }, { originY: timing(40, 400) });
      // The frame driver writes each frame into one object.
      const shown = (): Record<string, number> => ({ ...lastProgress() });
      const framesAfter = (mergeTime: number) =>
        FRAMES.map((frame) => {
          runFrame(2000 + mergeTime + frame);
          return shown();
        });
      /** The sequence as a native track until the new build. */
      const mergeLive = (mergeTime: number) => {
        startBatchAt(2000);
        manager.build(
          S.buildId,
          {},
          sequenceConfig(),
          LIMITS,
          PLATFORM_RULES,
          []
        );
        startBatchAt(2000 + mergeTime);
        const summary = manager.build(
          NEXT,
          {},
          nextConfig(),
          LIMITS,
          PLATFORM_RULES,
          [S]
        );
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, NEXT, [S]);
        manager.releaseBuilt(S.buildId);
        return { summary, atMerge: shown() };
      };
      /** The sequence on the frame driver from its start. */
      const mergeFrameDriven = (mergeTime: number) => {
        startBatchAt(2000);
        manager.build(
          S.buildId,
          {},
          sequenceConfig(),
          LIMITS,
          PLATFORM_RULES,
          []
        );
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, S.buildId, []);
        [200, mergeTime]
          .filter((frame) => frame <= mergeTime)
          .forEach((frame) => runFrame(2000 + frame));
        startBatchAt(2000 + mergeTime);
        manager.build(NEXT, {}, nextConfig(), LIMITS, PLATFORM_RULES, []);
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, NEXT, []);
        return { atMerge: shown() };
      };

      test.each([
        [100, 50],
        [300, 70],
      ])(
        'at %i ms the sequence starts again from its value of that time, as a sequence that was frame-driven from its start',
        (mergeTime, value) => {
          const live = mergeLive(mergeTime);
          const liveFrames = framesAfter(mergeTime);
          manager.stop(TAG);
          const frameDriven = mergeFrameDriven(mergeTime);
          const frameDrivenFrames = framesAfter(mergeTime);

          expect(live.summary?.needsFrameDriver).toBe(true);
          expect(live.atMerge).toEqual({ originX: value, originY: 0 });
          expect(live.atMerge).toEqual(frameDriven.atMerge);
          expect(liveFrames).toEqual(frameDrivenFrames);
          // The first part again: from the value at the merge to 100 in 200 ms, then the second part.
          expect(liveFrames.map(({ originX }) => originX)).toEqual([
            value + (100 - value) / 4,
            value + (100 - value) / 2,
            100,
            85,
            40,
            40,
          ]);
        }
      );
    });

    describe('a frame-driven start of a build after its origin or beside live leaves', () => {
      const LIVE = { buildId: 35, key: 'originX' };
      const NEXT = 36;
      const buildAt = (
        timestamp: number,
        buildId: number,
        config: () => LayoutAnimation,
        liveLeaves: (typeof LIVE)[] = [],
        platformRules = PLATFORM_RULES
      ) => {
        startBatchAt(timestamp);
        manager.build(buildId, {}, config, LIMITS, platformRules, liveLeaves);
      };
      const startNextAt = (
        timestamp: number,
        liveLeaves: (typeof LIVE)[] = []
      ) => {
        startBatchAt(timestamp);
        manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, NEXT, liveLeaves);
      };

      afterEach(() => {
        manager.releaseBuilt(LIVE.buildId);
      });

      describe('in the replacement lead of a live leaf', () => {
        // The lead ends at 1132, where the replaced leaf is at 33.
        const liveValueAt = (timestamp: number, duration: number) =>
          expect.closeTo(33 * (1 - Math.max(0, timestamp - 1132) / duration));

        beforeEach(() => {
          buildAt(
            1100,
            LIVE.buildId,
            configOf({ originX: 25 }, { originX: timing(0, 200) }),
            [X],
            { ...PLATFORM_RULES, replacementLeadRefreshMs: 16 }
          );
        });

        test.each([
          ['on time', 1110, [1126, 1150]],
          ['in the lead', 1120, [1126, 1150]],
          ['after the lead', 1300, [1310]],
        ])(
          'a start %s keeps the start of the live leaf',
          (_, startTime, frameTimes) => {
            const shownAt = (timestamp: number) => ({
              originX: liveValueAt(timestamp, 200),
              originY: expect.closeTo((40 * (timestamp - 1110)) / 400),
            });
            buildAt(
              1110,
              NEXT,
              configOf({ originY: 0 }, { originY: timing(40, 400) }),
              [LIVE]
            );
            startNextAt(startTime, [LIVE]);
            expect(lastProgress()).toEqual(shownAt(startTime));
            for (const frameTime of frameTimes) {
              runFrame(frameTime);
              expect(lastProgress()).toEqual(shownAt(frameTime));
            }
          }
        );

        test('a new leaf with the same end value and another duration keeps the start of the live leaf', () => {
          buildAt(
            1110,
            NEXT,
            configOf({ originX: 33 }, { originX: timing(0, 400) }),
            [LIVE]
          );
          startNextAt(1110, [LIVE]);
          for (const frameTime of [1126, 1150]) {
            runFrame(frameTime);
            expect(lastProgress()).toEqual({
              originX: liveValueAt(frameTime, 400),
            });
          }
        });
      });

      test('a late start plays the parts of a live sequence that the build does not replace', () => {
        const sequence = onUIRuntime(() =>
          withSequence(
            timing(100, 200) as unknown as number,
            timing(40, 200) as unknown as number
          )
        );
        buildAt(
          2000,
          LIVE.buildId,
          configOf({ originX: 0 }, { originX: sequence })
        );
        buildAt(
          2100,
          NEXT,
          configOf({ originY: 0 }, { originY: timing(40, 400) }),
          [LIVE]
        );
        startNextAt(2400, [LIVE]);
        expect(lastProgress()).toEqual({ originX: 70, originY: 30 });
      });

      test('a late start continues a live spring that the build does not replace', () => {
        const spring = onUIRuntime(() =>
          withSpring(200, { stiffness: 49, damping: 14, mass: 1 })
        );
        // The closed form of this critically damped spring from 0.
        const springValueAt = (timestamp: number) => {
          const phase = (7 * (timestamp - 2000)) / 1000;
          return 200 * (1 - (1 + phase) * Math.exp(-phase));
        };
        const shownAt = (timestamp: number) => ({
          originX: expect.closeTo(springValueAt(timestamp), 9),
          originY: expect.closeTo((40 * (timestamp - 2100)) / 800, 9),
        });
        buildAt(
          2000,
          LIVE.buildId,
          configOf({ originX: 0 }, { originX: spring })
        );
        buildAt(
          2100,
          NEXT,
          configOf({ originY: 0 }, { originY: timing(40, 800) }),
          [LIVE]
        );
        startNextAt(2400, [LIVE]);
        expect(lastProgress()).toEqual(shownAt(2400));
        for (const frameTime of [2416, 2470, 2530, 2590]) {
          runFrame(frameTime);
          expect(lastProgress()).toEqual(shownAt(frameTime));
        }
      });

      test('a late start ends each part of a sequence that ends at one time', () => {
        const sequence = onUIRuntime(() =>
          withSequence(
            timing(100, 100) as unknown as number,
            timing(60, 0) as unknown as number,
            timing(0, 100) as unknown as number
          )
        );
        buildAt(2000, NEXT, configOf({ originX: 0 }, { originX: sequence }));
        startNextAt(2150);
        expect(lastProgress()).toEqual({ originX: 30 });
      });

      test('a late start gives a repeat one frame beside a spring of the same transform', () => {
        const callback = jest.fn();
        const spring = onUIRuntime(() => withSpring(200));
        const repeat = onUIRuntime(() =>
          withRepeat(
            withTiming(10, { duration: 100, easing: Easing.linear }, callback),
            3
          )
        );
        buildAt(2000, NEXT, () => ({
          initialValues: { transform: [{ translateX: 0 }, { translateY: 0 }] },
          animations: {
            transform: [{ translateX: spring }, { translateY: repeat }],
          },
        }));
        startNextAt(2400);
        expect(callback.mock.calls).toEqual([[true, 10]]);
        expect(lastProgress().transform[1]).toEqual({ translateY: 10 });
        runFrame(2410);
        expect(callback.mock.calls).toEqual([[true, 10]]);
        expect(lastProgress().transform[1]).toEqual({ translateY: 1 });
      });
    });

    test('an easing with mutable state: the track is the fit of the build, a later build has the same fit, and the frame driver reads the state in each frame', () => {
      const state = { exponent: 1 };
      const easing = (time: number) => time ** state.exponent;
      const config = configOf(
        { originY: 0 },
        {
          originY: onUIRuntime(() =>
            withTiming(100, { duration: 400, easing })
          ),
        }
      );
      const segmentsOf = (buildId: number) =>
        scalarSegmentsOf(
          manager.build(buildId, {}, config, LIMITS, PLATFORM_RULES, [])!
            .leaves[0].track
        )!;
      startBatchAt(2000);
      const atBuild = segmentsOf(24);
      expect(atBuild).toHaveLength(1);
      expect(atBuild[0].endValue).toBe(100);
      [1 / 3, 1 / 3, 2 / 3, 2 / 3].forEach((point, index) =>
        expect(atBuild[0].cubicBezier![index]).toBeCloseTo(point, 12)
      );

      state.exponent = 2;
      expect(segmentsOf(25)).toEqual(atBuild);
      manager.releaseBuilt(25);

      manager.startBuilt(TAG, LayoutAnimationType.LAYOUT, 24, []);
      runFrame(2200);
      expect(lastProgress()).toEqual({ originY: 25 });
      state.exponent = 3;
      runFrame(2200);
      expect(lastProgress()).toEqual({ originY: 12.5 });
    });

    describe('a transform leaf', () => {
      type Operations = Record<string, unknown>[];
      const T = { buildId: 31, key: 'transform' };
      const FRAME_TAG = 32;
      const DEGREE = Math.PI / 180;
      const DURATION = 400;

      const move = (toValue: number | string, duration = DURATION) =>
        onUIRuntime(() =>
          withTiming(toValue, { duration, easing: Easing.linear })
        );
      const transformOf = (
        initial: Operations,
        animations: Operations,
        others: Record<string, unknown> = {}
      ) =>
        configOf({ transform: initial } as unknown as Record<string, number>, {
          transform: animations,
          ...others,
        });
      const leafOf = (
        config: () => LayoutAnimation,
        live = [] as (typeof T)[]
      ) => {
        const summary = manager.build(
          33,
          {},
          config,
          { leaves: 6, transformOperations: 4, segments: 8 },
          PLATFORM_RULES,
          live
        )!;
        manager.releaseBuilt(33);
        return { ...summary, leaf: summary.leaves[0] };
      };
      const operationsOf = (value: unknown) =>
        value as { kind: string; value: number }[];
      // React Native reads a number as radians and a string with its unit.
      const scalarOf = (operation: Record<string, unknown>) => {
        const value = Object.values(operation)[0];
        return typeof value === 'string'
          ? parseFloat(value) * (value.endsWith('deg') ? DEGREE : 1)
          : (value as number);
      };
      const shownScalars = () =>
        (lastProgress().transform as Record<string, unknown>[]).map(scalarOf);

      const nativeForms: [string, Operations, () => Operations][] = [
        [
          'numbers',
          [{ rotate: 0 }, { translateX: 5 }],
          () => [{ rotate: move(2) }, { translateX: move(45) }],
        ],
        [
          'angles in degrees',
          [{ rotate: '10deg' }, { rotateX: '0deg' }],
          () => [{ rotate: move('100deg') }, { rotateX: move('-720deg') }],
        ],
        [
          'angles in radians',
          [{ rotateY: '0rad' }, { rotateZ: '1rad' }],
          () => [{ rotateY: move('3rad') }, { rotateZ: move('1rad') }],
        ],
        [
          'an end angle with no unit after radians',
          [{ rotate: '0rad' }, { scale: 1 }],
          () => [{ rotate: move('0.3') }, { scale: move(0) }],
        ],
        [
          'an end angle with no unit after degrees',
          [{ rotateX: '10deg' }],
          () => [{ rotateX: move('40') }],
        ],
        [
          'a plain value that is not the initial value',
          [{ scale: 1 }, { translateX: 0 }],
          () => [{ scale: move(2) }, { translateX: 30 }],
        ],
        [
          'a plain angle',
          [{ rotate: '10deg' }, { scaleX: 1 }],
          () => [{ rotate: '40deg' }, { scaleX: move(0.5) }],
        ],
        [
          'a timing with no duration',
          [{ translateY: 0 }, { scaleY: 1 }],
          () => [{ translateY: move(20, 0) }, { scaleY: move(3) }],
        ],
      ];
      test.each(nativeForms)(
        '%s: the summary has the values that the frame driver shows',
        (_, initial, animations) => {
          const { leaf } = leafOf(transformOf(initial, animations()));
          const starts = operationsOf(leaf.initialValue);
          const ends = timelinesOf(leaf.track)!.map(({ kind, segments }) => ({
            kind,
            value: segments[segments.length - 1].endValue,
          }));
          expect(leaf.track).toMatchObject({
            durationMs: DURATION,
            delayMs: 0,
          });
          expect(starts.map(({ kind }) => kind)).toEqual(
            initial.map((operation) => Object.keys(operation)[0])
          );

          startBatchAt(2000);
          manager.start(
            FRAME_TAG,
            LayoutAnimationType.LAYOUT,
            {},
            transformOf(initial, animations())
          );
          for (const elapsed of [0, 100, 200, 400]) {
            if (elapsed > 0) {
              runFrame(2000 + elapsed);
            }
            const operations = lastProgress().transform as Record<
              string,
              unknown
            >[];
            expect(
              operations.map((operation) => Object.keys(operation))
            ).toEqual(starts.map(({ kind }) => [kind]));
            const shown = operations.map(scalarOf);
            starts.forEach(({ value: start }, index) => {
              const end = ends[index].value;
              expect(shown[index]).toBeCloseTo(
                start + ((end - start) * elapsed) / DURATION,
                6
              );
            });
          }
          manager.stop(FRAME_TAG);
        }
      );

      test.each<[string, Operations, () => Operations]>([
        [
          'radians to degrees',
          [{ rotate: '0rad' }],
          () => [{ rotate: move('90deg') }],
        ],
        [
          'a number to degrees',
          [{ rotate: 0 }],
          () => [{ rotate: move('90deg') }],
        ],
        [
          'degrees to a number',
          [{ rotate: '0deg' }],
          () => [{ rotate: move(90) }],
        ],
        [
          'an angle with another unit',
          [{ rotate: '0turn' }],
          () => [{ rotate: move('1turn') }],
        ],
        [
          'degrees to radians',
          [{ rotate: '0deg' }],
          () => [{ rotate: move('1rad') }],
        ],
        [
          'an initial angle with no unit',
          [{ rotate: '0' }],
          () => [{ rotate: move('0.3') }],
        ],
        [
          'an initial angle with no unit and an end in radians',
          [{ rotate: '0' }],
          () => [{ rotate: move('0.3rad') }],
        ],
        [
          'a length with no unit after a percent',
          [{ translateX: '0%' }],
          () => [{ translateX: move('50') }],
        ],
        [
          'a translation in percent',
          [{ translateX: '0%' }],
          () => [{ translateX: move('50%') }],
        ],
        ['no initial value', [], () => [{ rotate: move(1) }]],
        [
          'an initial value of another operation',
          [{ rotateX: 0 }],
          () => [{ rotate: move(1) }],
        ],
        [
          'two keys in one operation',
          [{ scaleX: 1, scaleY: 1 }],
          () => [{ scaleX: move(2), scaleY: move(2) }],
        ],
        [
          'a matrix',
          [{ matrix: [1, 0, 0, 1, 0, 0] }],
          () => [{ matrix: move(1) }],
        ],
      ])('%s has no native values', (_, initial, animations) => {
        const { leaf } = leafOf(transformOf(initial, animations()));
        expect(leaf.initialValue).toBeUndefined();
        expect(leaf.track).toBeUndefined();
      });

      test.each<[string, () => Operations, number, number, number[][][]]>([
        [
          'two durations',
          () => [{ rotate: move(1) }, { translateX: move(10, 200) }],
          0,
          400,
          [
            [[400, 1]],
            [
              [200, 10],
              [400, 10],
            ],
          ],
        ],
        [
          'a delay on one operation',
          () => [
            { rotate: move(1) },
            {
              translateX: onUIRuntime(() =>
                withDelay(100, move(10) as unknown as number)
              ),
            },
          ],
          0,
          500,
          [
            [
              [400, 1],
              [500, 1],
            ],
            [
              [100, 0],
              [500, 10],
            ],
          ],
        ],
        [
          'an operation that does not change, with another duration',
          () => [{ rotate: move(1) }, { translateX: move(0, 800) }],
          0,
          800,
          [
            [
              [400, 1],
              [800, 1],
            ],
            [[800, 0]],
          ],
        ],
        [
          'a delay on each operation and two durations',
          () => [
            {
              rotate: onUIRuntime(() =>
                withDelay(50, move(1, 100) as unknown as number)
              ),
            },
            {
              translateX: onUIRuntime(() =>
                withDelay(80, move(10, 300) as unknown as number)
              ),
            },
          ],
          50,
          330,
          [
            [
              [100, 1],
              [330, 1],
            ],
            [
              [30, 0],
              [330, 10],
            ],
          ],
        ],
      ])(
        '%s: each operation has its timeline in the track of the leaf',
        (_, animations, delayMs, durationMs, keys) => {
          const { leaf } = leafOf(
            transformOf([{ rotate: 0 }, { translateX: 0 }], animations())
          );
          expect(leaf.track).toMatchObject({ delayMs, durationMs });
          expect(
            timelinesOf(leaf.track)!.map(({ start, segments }) => [
              start,
              ...segments.map(({ endOffset, endValue }) => [
                Math.round(endOffset * durationMs * 1e6) / 1e6,
                endValue,
              ]),
            ])
          ).toEqual(keys.map((operationKeys) => [0, ...operationKeys]));
        }
      );

      test('an operation with control points keeps them beside an operation with another easing', () => {
        const { leaf } = leafOf(
          transformOf(
            [{ rotate: 0 }, { translateX: 0 }],
            [
              { rotate: move(1) },
              {
                translateX: onUIRuntime(() =>
                  withTiming(10, { duration: DURATION, easing: Easing.ease })
                ),
              },
            ]
          )
        );
        expect(timelinesOf(leaf.track)).toEqual([
          {
            kind: 'rotate',
            start: 0,
            segments: [{ endOffset: 1, endValue: 1 }],
          },
          {
            kind: 'translateX',
            start: 0,
            segments: [
              { endOffset: 1, endValue: 10, cubicBezier: [0.42, 0, 1, 1] },
            ],
          },
        ]);
      });

      test('a leaf with a spring with a callback on one operation has values and no track', () => {
        const { leaf } = leafOf(
          transformOf(
            [{ rotate: 0 }, { translateX: 0 }],
            [
              { rotate: move(1) },
              {
                translateX: onUIRuntime(() =>
                  withSpring(10, undefined, () => undefined)
                ),
              },
            ]
          )
        );
        expect(operationsOf(leaf.initialValue).length).toBe(2);
        expect(leaf.track).toBeUndefined();
        expect(leaf.hasPhaseOfNoDuration).toBeUndefined();
      });

      test('a spring operation is one spring segment, and the operation beside it holds its end value until the spring ends', () => {
        const { leaf } = leafOf(
          transformOf(
            [{ rotate: 0 }, { translateX: 0 }],
            [
              { rotate: move(1) },
              { translateX: onUIRuntime(() => withSpring(10)) },
            ]
          )
        );
        const GENTLE_OMEGA0 = Math.sqrt(900 / 4);
        const settleMs = leaf.track!.durationMs;
        expect(settleMs).toBeGreaterThan(DURATION);
        expect(timelinesOf(leaf.track)).toEqual([
          {
            kind: 'rotate',
            start: 0,
            segments: [
              { endOffset: DURATION / settleMs, endValue: 1 },
              { endOffset: 1, endValue: 1 },
            ],
          },
          {
            kind: 'translateX',
            start: 0,
            segments: [
              {
                endOffset: 1,
                endValue: 10,
                spring: {
                  decay: GENTLE_OMEGA0 * (settleMs / 1000),
                  frequency: 0,
                  initialVelocity: 0,
                },
              },
            ],
          },
        ]);
      });

      test.each<[string, unknown, number | string, unknown[]]>([
        ['radians to degrees', '0rad', '90deg', ['0rad', '45rad', '90rad']],
        ['degrees to a number', '0deg', 90, ['0deg', '45deg', '90deg']],
        ['a number to degrees', 0, '90deg', [null, null, '90deg']],
        ['radians to no unit', '0rad', '0.3', ['0rad', '0.15rad', '0.3rad']],
        ['degrees to no unit', '0deg', '90', ['0deg', '45deg', '90deg']],
      ])(
        'the frame driver gives %s the unit of the initial value',
        (_, initial, toValue, shown) => {
          startBatchAt(2000);
          manager.start(
            FRAME_TAG,
            LayoutAnimationType.LAYOUT,
            {},
            transformOf([{ rotate: initial }], [{ rotate: move(toValue) }])
          );
          const rotations = [0, 200, 400].map((elapsed) => {
            if (elapsed > 0) {
              runFrame(2000 + elapsed);
            }
            return JSON.parse(JSON.stringify(lastProgress())).transform[0]
              .rotate;
          });
          expect(rotations).toEqual(shown);
          manager.stop(FRAME_TAG);
        }
      );

      test('a leaf with more operations than the limit has no summary and keeps its plain values', () => {
        const animations = [
          { rotate: 1 },
          { translateX: 10 },
          { translateY: 10 },
          { scaleX: 2 },
          { scaleY: 2 },
        ];
        const summary = manager.build(
          33,
          {},
          transformOf(animations, animations),
          NATIVE_LIMITS,
          PLATFORM_RULES,
          []
        );
        manager.releaseBuilt(33);
        expect(summary).toMatchObject({
          exceededLimit: 'transformOperations',
          leaves: [],
        });
        expect(animations[0].rotate).toBe(1);
      });

      test('one delay on each operation is the delay of the leaf', () => {
        const delayed = (toValue: number) =>
          onUIRuntime(() => withDelay(100, move(toValue) as unknown as number));
        const { leaf } = leafOf(
          transformOf(
            [{ rotate: 0 }, { translateX: 0 }],
            [{ rotate: delayed(1) }, { translateX: delayed(10) }]
          )
        );
        expect(leaf.track).toMatchObject({
          durationMs: DURATION,
          delayMs: 100,
        });
      });

      test('a leaf of plain values has a track with no duration', () => {
        const { leaf } = leafOf(
          transformOf(
            [{ rotate: 0 }, { translateX: 0 }],
            [{ rotate: 1 }, { translateX: 10 }]
          )
        );
        expect(leaf).toMatchObject({
          initialValue: [
            { kind: 'rotate', value: 1 },
            { kind: 'translateX', value: 10 },
          ],
          track: { durationMs: 0, delayMs: 0 },
        });
      });

      test('a transform operation that the builder shares between the initial values and the animations gives the leaf of a copy', () => {
        const leavesOf = (shares: boolean) => {
          const rotate = { rotate: '45deg' };
          return leafOf(
            transformOf(
              [{ translateX: 0 }, rotate],
              [{ translateX: move(100) }, shares ? rotate : { ...rotate }]
            )
          ).leaves;
        };
        expect(leavesOf(true)).toEqual(leavesOf(false));
      });

      test('a builder that gives one object as the initial values and the animations gives the leaves of two objects', () => {
        const leavesOf = (shares: boolean) => {
          const pose = () => ({ opacity: 1, transform: [{ rotate: '45deg' }] });
          const initialValues = pose();
          return leafOf(
            () =>
              ({
                initialValues,
                animations: shares ? initialValues : pose(),
              }) as unknown as LayoutAnimation
          ).leaves;
        };
        expect(leavesOf(true)).toEqual(leavesOf(false));
      });

      describe('with a native track', () => {
        const liveConfig = (rotate: [unknown, number | string]) =>
          transformOf(
            [{ rotate: rotate[0] }, { translateX: 0 }],
            [{ rotate: move(rotate[1]) }, { translateX: move(100) }]
          );
        const NUMBERS: [unknown, number | string] = [0, 2];
        const DEGREES: [unknown, number | string] = ['0deg', '90deg'];
        const buildLive = (rotate = NUMBERS) => {
          startBatchAt(1000);
          manager.build(
            T.buildId,
            {},
            liveConfig(rotate),
            LIMITS,
            PLATFORM_RULES,
            []
          );
          startBatchAt(1100);
        };

        afterEach(() => {
          manager.stop(FRAME_TAG);
          manager.releaseBuilt(T.buildId);
        });

        test('the capture gives each operation at the batch time', () => {
          buildLive();
          expect(manager.captureLiveLeaves([T])).toEqual({
            transform: [{ rotate: 0.5 }, { translateX: 25 }],
          });
        });

        test('the capture keeps the unit of an angle', () => {
          buildLive(DEGREES);
          expect(manager.captureLiveLeaves([T])).toEqual({
            transform: [{ rotate: '22.5deg' }, { translateX: 25 }],
          });
        });

        test('a later builder call that changes the returned initial values does not move the live leaves', () => {
          const rotation = { rotate: 0 };
          const pose = {
            opacity: 0,
            transform: [rotation, { translateX: 0 }],
          };
          const liveLeaves = [T, { buildId: T.buildId, key: 'opacity' }];
          startBatchAt(1000);
          manager.build(
            T.buildId,
            {},
            () =>
              ({
                initialValues: pose,
                animations: {
                  opacity: move(1),
                  transform: [{ rotate: move(2) }, { translateX: move(100) }],
                },
              }) as unknown as LayoutAnimation,
            LIMITS,
            PLATFORM_RULES,
            []
          );
          startBatchAt(1100);
          manager.build(
            34,
            {},
            () => {
              pose.opacity = 0.5;
              rotation.rotate = 1;
              pose.transform[1] = { translateX: 50 };
              return configOf({ originY: 0 }, { originY: move(40, 100) })();
            },
            LIMITS,
            PLATFORM_RULES,
            liveLeaves
          );
          const shown = {
            opacity: 0.25,
            transform: [{ rotate: 0.5 }, { translateX: 25 }],
          };
          expect(manager.captureLiveLeaves(liveLeaves)).toEqual(shown);

          manager.startBuilt(
            FRAME_TAG,
            LayoutAnimationType.LAYOUT,
            34,
            liveLeaves
          );
          expect(lastProgress()).toEqual({ ...shown, originY: 0 });
          runFrame(1200);
          expect(lastProgress()).toEqual({
            opacity: 0.5,
            transform: [{ rotate: 1 }, { translateX: 50 }],
            originY: 40,
          });
        });

        const relations: [string, () => Operations, boolean, boolean][] = [
          [
            'the same end values and timing',
            () => [{ rotate: move(2) }, { translateX: move(100) }],
            true,
            false,
          ],
          [
            'other end values',
            () => [{ rotate: move(1) }, { translateX: move(50) }],
            false,
            false,
          ],
          [
            'one other end value',
            () => [{ rotate: move(2) }, { translateX: move(50) }],
            false,
            true,
          ],
          [
            'the same end values and another duration',
            () => [{ rotate: move(2, 200) }, { translateX: move(100, 200) }],
            false,
            true,
          ],
          [
            'a plain value beside the same end value',
            () => [{ rotate: move(2) }, { translateX: 100 }],
            false,
            true,
          ],
          [
            'another operation',
            () => [{ rotateX: move(2) }, { translateX: move(100) }],
            false,
            true,
          ],
          ['one operation less', () => [{ rotate: move(2) }], false, true],
        ];
        test.each(relations)(
          'a new leaf with %s: continues %s, needs the frame driver %s',
          (_, animations, continuesLiveLeaf, needsFrameDriver) => {
            buildLive();
            const summary = leafOf(
              transformOf([{ rotate: 0.5 }, { translateX: 25 }], animations()),
              [T]
            );
            expect(summary.needsFrameDriver).toBe(needsFrameDriver);
            expect(summary.leaf.continuesLiveLeaf).toBe(continuesLiveLeaf);
          }
        );

        test('an absent leaf continues a live leaf of numbers and needs the frame driver for an angle with a unit', () => {
          const next = () => configOf({ originY: 0 }, { originY: move(40) });
          buildLive();
          expect(leafOf(next(), [T]).needsFrameDriver).toBe(false);
          manager.releaseBuilt(T.buildId);
          buildLive(DEGREES);
          expect(leafOf(next(), [T]).needsFrameDriver).toBe(true);
        });

        test('a live angle whose end has no unit has the relations of an angle with a unit', () => {
          const UNITLESS_END: [unknown, number | string] = ['0rad', '0.3'];
          buildLive(UNITLESS_END);
          expect(manager.captureLiveLeaves([T])).toEqual({
            transform: [{ rotate: '0.075rad' }, { translateX: 25 }],
          });
          expect(
            leafOf(configOf({ originY: 0 }, { originY: move(40) }), [T])
              .needsFrameDriver
          ).toBe(true);
          const sameEnd = leafOf(
            transformOf(
              [{ rotate: '0.075rad' }, { translateX: 25 }],
              [{ rotate: move('0.3') }, { translateX: move(50) }]
            ),
            [T]
          );
          expect(sameEnd.needsFrameDriver).toBe(false);
          expect(sameEnd.leaf.continuesLiveLeaf).toBe(false);
        });

        test('a numeric target cannot continue a rotation to the same number of degrees', () => {
          buildLive(['0deg', '2deg']);
          const next = liveConfig(NUMBERS)();
          const summary = leafOf(
            () => ({
              initialValues: { ...next.initialValues, originX: 0 },
              animations: { ...next.animations, originX: timing(80, DURATION) },
            }),
            [T]
          );
          expect(summary.leaves[1]).toMatchObject({
            key: 'originX',
            track: { kind: 'scalar' },
          });
          expect(summary.leaf.continuesLiveLeaf).toBe(false);
          expect(summary.needsFrameDriver).toBe(true);
        });

        test('a new leaf with the same angle in degrees replaces the live leaf', () => {
          buildLive(DEGREES);
          const summary = leafOf(
            transformOf(
              [{ rotate: '22.5deg' }, { translateX: 25 }],
              [{ rotate: move('90deg') }, { translateX: move(50) }]
            ),
            [T]
          );
          expect(summary.needsFrameDriver).toBe(false);
          expect(summary.leaf.continuesLiveLeaf).toBe(false);
        });

        const laterStarts: [
          string,
          (rotate: typeof NUMBERS) => () => LayoutAnimation,
        ][] = [
          [
            'no transform leaf',
            () => configOf({ originY: 0 }, { originY: move(40, 100) }),
          ],
          [
            'the same end values',
            ([start, end]) =>
              transformOf(
                [{ rotate: start === 0 ? 0.5 : '22.5deg' }, { translateX: 25 }],
                [{ rotate: move(end) }, { translateX: move(100) }]
              ),
          ],
          [
            'one other end value',
            ([start, end]) =>
              transformOf(
                [{ rotate: start === 0 ? 0.5 : '22.5deg' }, { translateX: 25 }],
                [{ rotate: move(end) }, { translateX: move(-50, 200) }]
              ),
          ],
        ];
        for (const [unitName, rotate] of [
          ['numbers', NUMBERS],
          ['degrees', DEGREES],
        ] as const) {
          test.each(laterStarts)(
            `${unitName}: a frame-driven start with %s gives the frames of the frame driver alone`,
            (_, next) => {
              const framesOf = (startNext: () => void) => {
                const shown: unknown[] = [];
                const pushFrame = () =>
                  shown.push(JSON.parse(JSON.stringify(lastProgress())));
                startNext();
                pushFrame();
                for (const timestamp of [1150, 1200, 1300, 1500]) {
                  runFrame(timestamp);
                  pushFrame();
                }
                manager.stop(FRAME_TAG);
                return shown;
              };

              buildLive(rotate);
              const transferred = framesOf(() => {
                manager.build(34, {}, next(rotate), LIMITS, PLATFORM_RULES, [
                  T,
                ]);
                manager.startBuilt(FRAME_TAG, LayoutAnimationType.LAYOUT, 34, [
                  T,
                ]);
              });

              startBatchAt(1000);
              manager.start(
                FRAME_TAG,
                LayoutAnimationType.LAYOUT,
                {},
                liveConfig(rotate)
              );
              runFrame(1100);
              startBatchAt(1100);
              const frameDriven = framesOf(() =>
                manager.start(
                  FRAME_TAG,
                  LayoutAnimationType.LAYOUT,
                  {},
                  next(rotate)
                )
              );

              expect(transferred).toEqual(frameDriven);
            }
          );
        }

        test('the frame driver keeps the timeline of a number for the same end value and starts an angle with a unit again', () => {
          const rotationsAfterRestart = (rotate: typeof NUMBERS) => {
            startBatchAt(1000);
            manager.start(
              FRAME_TAG,
              LayoutAnimationType.LAYOUT,
              {},
              liveConfig(rotate)
            );
            runFrame(1100);
            startBatchAt(1100);
            manager.start(
              FRAME_TAG,
              LayoutAnimationType.LAYOUT,
              {},
              laterStarts[1][1](rotate)
            );
            runFrame(1200);
            const rotation = shownScalars()[0];
            manager.stop(FRAME_TAG);
            return rotation;
          };
          // The first timeline gives one half of the way at 1200.
          expect(rotationsAfterRestart(NUMBERS)).toBeCloseTo(1, 6);
          expect(rotationsAfterRestart(DEGREES)).toBeCloseTo(
            (22.5 + 67.5 / 4) * DEGREE,
            6
          );
        });
      });
    });
  });
});
