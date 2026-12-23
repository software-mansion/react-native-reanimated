import {
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from '../src/animation';
import { defineAnimation } from '../src/animation/util';
import { logger } from '../src/common';
import type {
  AnimatableValue,
  AnimationObject,
  LayoutAnimation,
  Timestamp,
} from '../src/commonTypes';
import { LayoutAnimationType } from '../src/commonTypes';
import { Easing } from '../src/Easing';
import { initializeLayoutAnimationsManager } from '../src/layoutReanimation/animationsManager.native';
import {
  SharedTransition,
  SharedTransitionType,
} from '../src/layoutReanimation/SharedTransition';
import { makeMutable } from '../src/mutables';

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
  performance: globalThis.performance,
  requestAnimationFrameFinalizer: globalThis.requestAnimationFrameFinalizer,
};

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

describe('LayoutAnimationsManager', () => {
  let frameFinalizers: Array<() => void>;
  let getAnimationTimestamp: jest.Mock;
  let performanceNow: jest.Mock;

  function setClocks(animationTimestamp: number, now = animationTimestamp) {
    getAnimationTimestamp.mockReturnValue(animationTimestamp);
    performanceNow.mockReturnValue(now);
  }

  beforeEach(() => {
    frameFinalizers = [];
    getAnimationTimestamp = jest.fn();
    performanceNow = jest.fn(() => 0);
    globalThis.__frameTimestamp = undefined;
    globalThis._getAnimationTimestamp = getAnimationTimestamp;
    globalThis.performance = { now: performanceNow } as unknown as Performance;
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
    globalThis.performance = originalGlobals.performance;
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
    expect(performanceNow).not.toHaveBeenCalled();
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
      setClocks(100);
      manager.start(tag, type, {}, () => enteringAnimation);
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(116);
      frames.splice(0).forEach((frame) => frame(116));
      setClocks(140);
      frames.splice(0).forEach((frame) => frame(140));
    }

    const linear = (toValue: number) =>
      withTiming(toValue, { duration: 1000, easing: Easing.linear });
    const restartTimestamp = 700;

    // Starts an opacity timing at 100 ms in a mount that blocks until 700 ms.
    function startBlocked(tag: number) {
      setClocks(100);
      manager.start(tag, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(700);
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
      setClocks(100);
      for (const tag of [21, 22]) {
        manager.start(tag, LayoutAnimationType.ENTERING, {}, () => ({
          initialValues: { opacity: 0 },
          animations: { opacity: linear(1) },
        }));
      }
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      getAnimationTimestamp.mockReturnValueOnce(700).mockReturnValue(900);
      performanceNow.mockReturnValueOnce(700).mockReturnValue(100);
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
      setClocks(100);
      manager.start(29, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      manager.start(29, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(29, {
        opacity: expect.closeTo((750 - restartTimestamp) / 1000),
        width: expect.closeTo(((750 - restartTimestamp) / 1000) * 50),
      });
      manager.stop(29);
    });

    test('resumes a retained property from its progress when a retarget mount blocks', () => {
      setClocks(100);
      manager.start(30, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(116);
      frames.splice(0).forEach((frame) => frame(116));
      setClocks(500);
      frames.splice(0).forEach((frame) => frame(500));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      manager.start(30, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(1100);
      frames.splice(0).forEach((frame) => frame(500));
      frames.splice(0).forEach((frame) => frame(1150));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(30, {
        opacity: expect.closeTo(0.4 + 50 / 1000),
        width: expect.closeTo((50 / 1000) * 50),
      });
      manager.stop(30);
    });

    test('keeps the values that finished at the start of a restarted animation', () => {
      setClocks(100);
      manager.start(27, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0, zIndex: 0, width: 0 },
        animations: {
          opacity: linear(1),
          zIndex: 5,
          width: withTiming(50, { duration: 0 }),
        },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(700);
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
      setClocks(100);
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
      setClocks(700);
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
      setClocks(100);
      manager.start(32, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: fade(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(116);
      frames.splice(0).forEach((frame) => frame(116));
      setClocks(250);
      frames.splice(0).forEach((frame) => frame(250));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      manager.start(32, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: {},
        animations: { opacity: withDelay(100, fade(0)) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(850);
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
      setClocks(100);
      manager.start(35, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 100 },
        animations: { width: linearWidth() },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(116);
      frames.splice(0).forEach((frame) => frame(116));
      setClocks(250);
      frames.splice(0).forEach((frame) => frame(250));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      manager.start(35, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: {},
        animations: { width: withDelay(100, linearWidth()) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(290);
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
      setClocks(100);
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
      setClocks(700);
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
      setClocks(100);
      manager.start(34, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: {
          opacity: withRepeat(linearCustom(1), 2) as unknown as number,
        },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(700);
      frames.splice(0).forEach((frame) => frame(116));
      frames.splice(0).forEach((frame) => frame(1000));
      frames.splice(0).forEach((frame) => frame(1016));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(34, {
        opacity: expect.closeTo(16 / 300),
      });
      manager.stop(34);
    });

    test('does not restart an animation whose first frame is on time', () => {
      setClocks(100);
      manager.start(23, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(130);
      frames.splice(0).forEach((frame) => frame(130));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(23, {
        opacity: expect.closeTo(0.03),
      });
      manager.stop(23);
    });

    describe('when slow animations scale the animation clock by 10', () => {
      const tags = [36, 37];

      // Starts opacity timings at 100 ms in a mount that blocks for `blockedTime`.
      function startBlockedFor(blockedTime: number) {
        setClocks(100, 5000);
        for (const tag of tags) {
          manager.start(tag, LayoutAnimationType.LAYOUT, {}, () => ({
            initialValues: { opacity: 0 },
            animations: { opacity: linear(1) },
          }));
        }
        frameFinalizers.splice(0).forEach((finalizer) => finalizer());
        setClocks(100 + blockedTime / 10, 5000 + blockedTime);
      }

      function expectOpacity(opacity: number) {
        for (const tag of tags) {
          expect(globalThis._notifyAboutProgress).toHaveBeenCalledWith(tag, {
            opacity: expect.closeTo(opacity, 5),
          });
        }
      }

      afterEach(() => {
        tags.forEach((tag) => manager.stop(tag));
      });

      test('restarts all animations of a mount that blocks for 100 ms', () => {
        startBlockedFor(100);
        frames.splice(0).forEach((frame) => frame(100));
        setClocks(150, 5500);
        frames.splice(0).forEach((frame) => frame(150));

        expectOpacity((150 - 110) / 1000);
        expect(performanceNow).toHaveBeenCalledTimes(2);
        expect(getAnimationTimestamp).toHaveBeenCalledTimes(2);
      });

      test.each([
        { blockedTime: 32, startTimestamp: 100, animationClockReads: 1 },
        { blockedTime: 33, startTimestamp: 103.3, animationClockReads: 2 },
      ])(
        'starts at $startTimestamp ms after a block of $blockedTime ms',
        ({ blockedTime, startTimestamp, animationClockReads }) => {
          startBlockedFor(blockedTime);
          frames.splice(0).forEach((frame) => frame(100));
          setClocks(150, 5500);
          frames.splice(0).forEach((frame) => frame(150));

          expectOpacity((150 - startTimestamp) / 1000);
          expect(performanceNow).toHaveBeenCalledTimes(2);
          expect(getAnimationTimestamp).toHaveBeenCalledTimes(
            animationClockReads
          );
        }
      );
    });

    test('does not restart an animation whose clock jumps in a short mount', () => {
      setClocks(100);
      manager.start(38, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(700, 110);
      frames.splice(0).forEach((frame) => frame(700));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(38, {
        opacity: expect.closeTo(0.6),
      });
      manager.stop(38);
    });

    test('does not restart an animation that starts inside a frame', () => {
      globalThis.__frameTimestamp = 100;
      manager.start(24, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
      }));
      globalThis.__frameTimestamp = undefined;
      setClocks(700);
      frames.splice(0).forEach((frame) => frame(700));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(24, {
        opacity: expect.closeTo(0.6),
      });
      manager.stop(24);
    });

    test('lets a later retarget continue the restarted timing', () => {
      const callbackTimestamps: Array<number | undefined> = [];
      setClocks(100);
      manager.start(25, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { opacity: 0 },
        animations: { opacity: linear(1) },
        callback: () => callbackTimestamps.push(globalThis.__frameTimestamp),
      }));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(700);
      frames.splice(0).forEach((frame) => frame(100));
      frames.splice(0).forEach((frame) => frame(750));
      frameFinalizers.splice(0).forEach((finalizer) => finalizer());
      setClocks(760);
      manager.start(25, LayoutAnimationType.LAYOUT, {}, () => ({
        initialValues: { width: 0 },
        animations: { width: linear(50) },
      }));

      expect(callbackTimestamps).toEqual([760]);
      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(25, {
        opacity: expect.closeTo((760 - restartTimestamp) / 1000),
        width: 0,
      });

      setClocks(776);
      frames.splice(0).forEach((frame) => frame(776));

      expect(globalThis._notifyAboutProgress).toHaveBeenLastCalledWith(25, {
        opacity: expect.closeTo((776 - restartTimestamp) / 1000),
        width: expect.closeTo((16 / 1000) * 50),
      });
      manager.stop(25);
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
});
