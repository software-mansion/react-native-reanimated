import { Platform } from 'react-native';
import {
  createSynchronizable,
  runOnUISync,
  scheduleOnMain,
  scheduleOnUI,
} from 'react-native-worklets';

import {
  describe,
  expect,
  expectEventually,
  test,
} from '../../../ReJest/RuntimeTestsApi';
import {
  countNativeFrameRequests,
  sleepOnMain,
} from '../../../ReJest/utils/nativeFrameRequests';

const SETTLE_MS = 200;
const WINDOW_MS = 300;
const FINALIZER_ERROR = 'error thrown by a frame finalizer';
const GC_ROUNDS = 4;
const GC_ROUND_MS = 100;
const IDLE_FRAMES_BEFORE_PAUSE = 4;

type AnimationFrameQueueTestGlobal = typeof globalThis & {
  __startAnimationFrameQueueTestProbe: (
    displayLinkCounter: object,
    referenceCounter: object,
    publicationCounter: object,
    publicationGate: object,
    publicationOutcome: object
  ) => void;
  __stopAnimationFrameQueueTestProbe: () => void;
  __testOriginalNativeRequestAnimationFrame?: typeof globalThis.__nativeRequestAnimationFrame;
};

type RetentionGlobal = typeof globalThis & {
  __completedCallbackCapture?: WeakRef<object>;
};

function isCompletedCallbackCaptureAlive() {
  return runOnUISync(() => {
    'worklet';
    globalThis.gc!();
    return (
      (globalThis as RetentionGlobal).__completedCallbackCapture?.deref() !==
      undefined
    );
  });
}

describe('native frame requests of the UI Runtime', () => {
  const debugTest = __DEV__ ? test : test.skip;
  const iosTest = Platform.OS === 'ios' ? test : test.skip;

  test('requests no frames while idle', async () => {
    await sleepOnMain(SETTLE_MS);

    const count = await countNativeFrameRequests(WINDOW_MS);

    expect(count).toBe(0);
  });

  test('requests one frame for a requestAnimationFrame callback', async () => {
    await sleepOnMain(SETTLE_MS);

    const count = await countNativeFrameRequests(WINDOW_MS, () => {
      scheduleOnUI(() => {
        'worklet';
        requestAnimationFrame(() => {});
      });
    });

    expect(count).toBe(1);
  });

  iosTest('pauses after four idle frames and resumes', async () => {
    await sleepOnMain(SETTLE_MS);

    const displayLinkTicks = createSynchronizable(0, { fixedType: true });
    const referenceTicks = createSynchronizable(0, { fixedType: true });
    const publicationAttempts = createSynchronizable(0, { fixedType: true });
    const publicationGate = createSynchronizable(0, { fixedType: true });
    const publicationOutcome = createSynchronizable(0, { fixedType: true });
    const lastFlushTick = createSynchronizable(0, { fixedType: true });
    const flushCount = createSynchronizable(0, { fixedType: true });
    const testGlobal = globalThis as AnimationFrameQueueTestGlobal;
    testGlobal.__startAnimationFrameQueueTestProbe(
      displayLinkTicks,
      referenceTicks,
      publicationAttempts,
      publicationGate,
      publicationOutcome
    );
    let probeRunning = true;

    try {
      runOnUISync(() => {
        'worklet';
        const uiGlobal = globalThis as AnimationFrameQueueTestGlobal;
        const original = uiGlobal.__nativeRequestAnimationFrame;
        uiGlobal.__testOriginalNativeRequestAnimationFrame = original;
        uiGlobal.__nativeRequestAnimationFrame = (flush) => {
          original((timestamp) => {
            lastFlushTick.setDirty(displayLinkTicks.getDirty());
            flushCount.setDirty(flushCount.getDirty() + 1);
            flush(timestamp);
          });
        };
      });

      let completedCount = 0;
      const onCompleted = () => {
        completedCount++;
      };

      scheduleOnUI(() => {
        'worklet';
        requestAnimationFrame(() => scheduleOnMain(onCompleted));
      });
      await expectEventually(() => completedCount).toBe(1);

      await expectEventually(
        () =>
          displayLinkTicks.getBlocking() >=
          lastFlushTick.getBlocking() + IDLE_FRAMES_BEFORE_PAUSE
      ).toBe(true);
      const pausedAt = displayLinkTicks.getBlocking();
      expect(pausedAt - lastFlushTick.getBlocking()).toBe(
        IDLE_FRAMES_BEFORE_PAUSE
      );
      const referenceAtPause = referenceTicks.getBlocking();
      await expectEventually(
        () => referenceTicks.getBlocking() >= referenceAtPause + 2
      ).toBe(true);
      expect(displayLinkTicks.getBlocking()).toBe(pausedAt);
      expect(flushCount.getBlocking()).toBe(1);

      scheduleOnUI(() => {
        'worklet';
        requestAnimationFrame(() => scheduleOnMain(onCompleted));
      });
      await expectEventually(() => completedCount).toBe(2);

      expect(lastFlushTick.getBlocking()).toBe(pausedAt + 1);
      expect(flushCount.getBlocking()).toBe(2);

      referenceTicks.lock();
      try {
        const lockedUntil = performance.now() + SETTLE_MS;
        let currentTime = performance.now();
        while (currentTime < lockedUntil) {
          currentTime = performance.now();
        }
        testGlobal.__stopAnimationFrameQueueTestProbe();
        probeRunning = false;
      } finally {
        referenceTicks.unlock();
      }

      testGlobal.__startAnimationFrameQueueTestProbe(
        displayLinkTicks,
        referenceTicks,
        publicationAttempts,
        publicationGate,
        publicationOutcome
      );
      probeRunning = true;
      await expectEventually(() => referenceTicks.getBlocking() > 0).toBe(true);

      testGlobal.__stopAnimationFrameQueueTestProbe();
      probeRunning = false;

      const stalePublicationOutcome = createSynchronizable(0, {
        fixedType: true,
      });
      const restartedPublicationOutcome = createSynchronizable(0, {
        fixedType: true,
      });
      publicationGate.lock();
      try {
        testGlobal.__startAnimationFrameQueueTestProbe(
          displayLinkTicks,
          referenceTicks,
          publicationAttempts,
          publicationGate,
          stalePublicationOutcome
        );
        probeRunning = true;
        await expectEventually(
          () => publicationAttempts.getBlocking() > 0
        ).toBe(true);

        testGlobal.__stopAnimationFrameQueueTestProbe();
        probeRunning = false;
        testGlobal.__startAnimationFrameQueueTestProbe(
          displayLinkTicks,
          referenceTicks,
          publicationAttempts,
          publicationGate,
          restartedPublicationOutcome
        );
        probeRunning = true;
      } finally {
        publicationGate.unlock();
      }

      await expectEventually(() => stalePublicationOutcome.getBlocking()).toBe(
        -1
      );
      await expectEventually(() => referenceTicks.getBlocking() > 0).toBe(true);
    } finally {
      runOnUISync(() => {
        'worklet';
        const uiGlobal = globalThis as AnimationFrameQueueTestGlobal;
        const original = uiGlobal.__testOriginalNativeRequestAnimationFrame;
        if (original) {
          uiGlobal.__nativeRequestAnimationFrame = original;
          uiGlobal.__testOriginalNativeRequestAnimationFrame = undefined;
        }
      });
      if (probeRunning) {
        testGlobal.__stopAnimationFrameQueueTestProbe();
      }
    }
  });

  iosTest(
    'does not overwrite a reused publication outcome after restart',
    async () => {
      const displayLinkTicks = createSynchronizable(0, { fixedType: true });
      const referenceTicks = createSynchronizable(0, { fixedType: true });
      const publicationAttempts = createSynchronizable(0, { fixedType: true });
      const stalePublicationGate = createSynchronizable(0, { fixedType: true });
      const restartedPublicationGate = createSynchronizable(0, {
        fixedType: true,
      });
      const reusedPublicationOutcome = createSynchronizable(0, {
        fixedType: true,
      });
      const testGlobal = globalThis as AnimationFrameQueueTestGlobal;
      let probeRunning = false;
      let staleGateLocked = false;
      let restartedGateLocked = false;

      try {
        stalePublicationGate.lock();
        staleGateLocked = true;
        restartedPublicationGate.lock();
        restartedGateLocked = true;

        testGlobal.__startAnimationFrameQueueTestProbe(
          displayLinkTicks,
          referenceTicks,
          publicationAttempts,
          stalePublicationGate,
          reusedPublicationOutcome
        );
        probeRunning = true;
        await expectEventually(
          () => publicationAttempts.getBlocking() > 0
        ).toBe(true);

        testGlobal.__stopAnimationFrameQueueTestProbe();
        probeRunning = false;
        testGlobal.__startAnimationFrameQueueTestProbe(
          displayLinkTicks,
          referenceTicks,
          publicationAttempts,
          restartedPublicationGate,
          reusedPublicationOutcome
        );
        probeRunning = true;

        stalePublicationGate.unlock();
        staleGateLocked = false;

        await expectEventually(
          () => publicationAttempts.getBlocking() > 0
        ).toBe(true);
        expect(reusedPublicationOutcome.getBlocking()).toBe(0);

        restartedPublicationGate.unlock();
        restartedGateLocked = false;

        await expectEventually(() =>
          reusedPublicationOutcome.getBlocking()
        ).toBe(1);
        expect(referenceTicks.getBlocking() > 0).toBe(true);
      } finally {
        if (staleGateLocked) {
          stalePublicationGate.unlock();
        }
        if (restartedGateLocked) {
          restartedPublicationGate.unlock();
        }
        if (probeRunning) {
          testGlobal.__stopAnimationFrameQueueTestProbe();
        }
      }
    }
  );

  test('requests one frame for many callbacks queued together', async () => {
    await sleepOnMain(SETTLE_MS);

    let completedCount = 0;
    const onCompleted = () => {
      completedCount++;
    };

    const count = await countNativeFrameRequests(WINDOW_MS, () => {
      scheduleOnUI(() => {
        'worklet';
        requestAnimationFrame(() => {
          scheduleOnMain(onCompleted);
        });
        requestAnimationFrame(() => {
          scheduleOnMain(onCompleted);
        });
        globalThis.requestAnimationFrameFinalizer(() => {
          scheduleOnMain(onCompleted);
        });
      });
    });

    expect(count).toBe(1);
    expect(completedCount).toBe(3);
  });

  test('requests one frame for a finalizer', async () => {
    await sleepOnMain(SETTLE_MS);

    const count = await countNativeFrameRequests(WINDOW_MS, () => {
      scheduleOnUI(() => {
        'worklet';
        globalThis.requestAnimationFrameFinalizer(() => {});
      });
    });

    expect(count).toBe(1);
  });

  test('runs a microtask queued by a finalizer in the same frame', async () => {
    await sleepOnMain(SETTLE_MS);
    let ranInSameFrame = false;
    const onMicrotask = (value: boolean) => {
      ranInSameFrame = value;
    };

    const count = await countNativeFrameRequests(WINDOW_MS, () => {
      scheduleOnUI(() => {
        'worklet';
        globalThis.requestAnimationFrameFinalizer(() => {
          const frameTimestamp = globalThis.__frameTimestamp;
          queueMicrotask(() => {
            scheduleOnMain(
              onMicrotask,
              frameTimestamp !== undefined &&
                globalThis.__frameTimestamp === frameTimestamp
            );
          });
        });
      });
    });

    expect(count).toBe(1);
    expect(ranInSameFrame).toBe(true);
  });

  debugTest(
    'runs the finalizers queued after a finalizer that throws',
    async () => {
      await sleepOnMain(SETTLE_MS);
      let laterFinalizerRan = false;
      const onLaterFinalizer = () => {
        laterFinalizerRan = true;
      };

      await expect(() => {
        scheduleOnUI(() => {
          'worklet';
          globalThis.requestAnimationFrameFinalizer(() => {
            throw new Error(FINALIZER_ERROR);
          });
          globalThis.requestAnimationFrameFinalizer(() => {
            scheduleOnMain(onLaterFinalizer);
          });
        });
      }).toThrow(FINALIZER_ERROR);
      await sleepOnMain(SETTLE_MS);

      expect(laterFinalizerRan).toBe(true);
      const count = await countNativeFrameRequests(WINDOW_MS);
      expect(count).toBe(0);
    }
  );

  test('releases a completed callback while idle', async () => {
    expect(typeof globalThis.gc).toBe('function');
    await sleepOnMain(SETTLE_MS);

    const count = await countNativeFrameRequests(WINDOW_MS, () => {
      runOnUISync(() => {
        'worklet';
        const capture = {};
        (globalThis as RetentionGlobal).__completedCallbackCapture =
          new WeakRef(capture);
        requestAnimationFrame(() => {
          return capture;
        });
      });
    });

    let isAlive = true;
    for (let round = 0; round < GC_ROUNDS && isAlive; round++) {
      isAlive = isCompletedCallbackCaptureAlive();
      await sleepOnMain(GC_ROUND_MS);
    }

    expect(count).toBe(1);
    expect(isAlive).toBe(false);
  });

  test('requests frames only while callbacks request more', async () => {
    await sleepOnMain(SETTLE_MS);

    const count = await countNativeFrameRequests(WINDOW_MS, () => {
      scheduleOnUI(() => {
        'worklet';
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {});
          });
        });
      });
    });

    expect(count).toBe(3);
  });
});
