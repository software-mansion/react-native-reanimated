import {
  Easing,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from '../src';
import { defineAnimation } from '../src/animation/util';
import { logger } from '../src/common';
import type {
  AnimatableValue,
  AnimationObject,
  LayoutAnimation,
  Timestamp,
} from '../src/commonTypes';
import { LayoutAnimationType, ReduceMotion } from '../src/commonTypes';
import { initializeLayoutAnimationsManager } from '../src/layoutReanimation/animationsManager.native';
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
      const summary = manager.build(90, {}, config, 3, []);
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

    test('keeps the original start time when a later batch replays a build', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(
        95,
        {},
        () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }),
        3,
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

    test('does not move a build that starts inside a frame', () => {
      getAnimationTimestamp.mockReturnValue(100);
      manager.build(
        96,
        {},
        () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }),
        3,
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
        3,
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

  describe('builds', () => {
    const summaryOf = (buildId: number, config: () => LayoutAnimation) =>
      manager.build(buildId, {}, config, 3, []);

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
      ])(
        'with %s, has a timing only when the frame driver animates',
        (_, makeAnimation, hasTiming, firstValue) => {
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

            expect(summary?.leaves[0].timing !== undefined).toBe(hasTiming);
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
            __nativeTiming: { toValue: 9, delaysMs: [10, 20] },
          } as unknown as number,
          originY: {
            reduceMotion: true,
            __nativeTiming: {},
          } as unknown as number,
        },
      }));
      manager.releaseBuilt(2);

      expect(summary).toMatchObject({
        exceedsLimit: false,
        hasInitialOnlyKeys: true,
        needsFrameDriver: false,
        leaves: [
          {
            key: 'originX',
            initialValue: 5,
            timing: { toValue: 9, delayMs: 30 },
            continuesLiveLeaf: false,
          },
          { key: 'originY', initialValue: undefined },
        ],
      });
    });

    test('the summary has no leaves when the builder gives too many', () => {
      const summary = summaryOf(3, () => ({
        initialValues: {},
        animations: { originX: 1, originY: 1, width: 1, height: 1 },
      }));
      manager.releaseBuilt(3);

      expect(summary).toMatchObject({ exceedsLimit: true, leaves: [] });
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

      test('a builder error goes once to React Native from the frame-driven start, which fails', async () => {
        const config = jest.fn(fail);

        expect(summaryOf(4, config)).toBeUndefined();
        expect(manager.startBuilt(11, LayoutAnimationType.LAYOUT, 4, [])).toBe(
          false
        );
        summaryOf(5, () => ({
          initialValues: { originX: 0 },
          animations: { originX: 40 },
        }));
        const started = manager.startBuilt(
          12,
          LayoutAnimationType.LAYOUT,
          5,
          []
        );
        manager.stop(12);
        await Promise.resolve();
        expect(started).toBe(true);
        expect(config).toHaveBeenCalledTimes(1);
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

      test('an error in the callback of a native build lets the next callbacks run', async () => {
        const first = jest.fn(fail);
        const second = jest.fn();
        summaryOf(61, makePendingConfig(first));
        summaryOf(62, makePendingConfig(second));

        manager.finishBuilt(61, true);
        manager.finishBuilt(62, true);
        manager.releaseBuilt(61);
        manager.releaseBuilt(62);
        await Promise.resolve();
        expect(first.mock.calls).toEqual([[true]]);
        expect(second.mock.calls).toEqual([[true]]);
        expect(report).toHaveBeenCalledTimes(1);
        expect(report).toHaveBeenCalledWith(error);
      });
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
        3,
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

    test('a new leaf with another end value replaces the live leaf', () => {
      const summary = manager.build(
        22,
        {},
        configOf({ originX: 25 }, { originX: timing(50, 400) }),
        3,
        [X]
      );
      manager.releaseBuilt(22);
      expect(summary).toMatchObject({
        needsFrameDriver: false,
        leaves: [{ key: 'originX', continuesLiveLeaf: false }],
      });
    });

    test('a new leaf with the same end value and timing continues the live leaf', () => {
      const summary = manager.build(
        22,
        {},
        configOf(
          { originX: 25, originY: 0 },
          { originX: timing(100, 400), originY: timing(40, 400) }
        ),
        3,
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
          3,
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
        3,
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
        3,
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

    test('a frame-driven start that continues a live leaf after a blocked mount keeps the timeline of the build', () => {
      manager.build(
        22,
        {},
        configOf({ originY: 0 }, { originY: timing(40, 1000) }),
        3,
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
        3,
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
        3,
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
  });
});
