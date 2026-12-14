import React, { useLayoutEffect, useState } from 'react';
import type { ViewStyle } from 'react-native';
import { StyleSheet, View } from 'react-native';
import type {
  LayoutAnimation,
  LayoutAnimationsValues,
} from 'react-native-reanimated';
import Animated, {
  Easing,
  FadeIn,
  getStaticFeatureFlag,
  LinearTransition,
  SlideInLeft,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { createSynchronizable, scheduleOnUI } from 'react-native-worklets';

import {
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import {
  blockUIThread,
  isSecondSurfaceAvailable,
} from '../../../ReJest/secondSurface';
import { recordDrawnValues } from '../viewSampler';
import type { Move, SecondSurface } from './nativeLayoutPushModelKit';
import {
  BLOCK_MS,
  blockOneFrame,
  countOf,
  describePushModel,
  eventsOf,
  faultsOf,
  leftOf,
  linearOf,
  MarkedScene,
  PROPERTIES,
  recordMove,
  report,
  routeSummaryOf,
  secondSurfaceTest,
  startSurface,
} from './nativeLayoutPushModelKit';
import type { TraceEvent } from './nativeLayoutTestKit';
import {
  BOX_REF,
  callbackOf,
  callbacks,
  DURATION,
  END_LEFT,
  FRAME_MS,
  movingGeometryTest,
  sample,
  START_LEFT,
  styles,
  takeTrace,
} from './nativeLayoutTestKit';

const SETTLE_MS = 300;

/** A native opacity track and this flag do not work together. */
const opacityWriteTest = getStaticFeatureFlag(
  'ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS'
)
  ? test.skip
  : movingGeometryTest;

const scrollWriteTest = isSecondSurfaceAvailable()
  ? opacityWriteTest
  : test.skip;

describePushModel('native layout push model races', () => {
  test('a removal in the frame that ends an entering gives its callback one time', async () => {
    const rounds: CallbackRound[] = [];
    for (let offset = -20; offset <= 60; offset += 2) {
      await render(<View />);
      await wait(50);
      await takeTrace();
      callbacks.length = 0;
      await render(<RemovedScene key={offset} />);
      const tag = getTestComponent(BOX_REF).getTag();
      await wait(DURATION + offset);
      scheduleOnUI(blockOneFrame, removed.remove);
      await wait(BLOCK_MS + SETTLE_MS);
      rounds.push({
        offset,
        callbacks: [...callbacks],
        ...routeSummaryOf(eventsOf(await takeTrace(), tag)),
      });
    }
    log('removal at the end', { rounds });
    expectOneCallbackOfEachStart(rounds);
  });

  movingGeometryTest(
    'a commit that gives a native entering to the frame driver in the frame of its end gives its callback one time',
    async () => {
      const rounds: CallbackRound[] = [];
      for (let offset = -20; offset <= 60; offset += 2) {
        await render(<View />);
        await wait(50);
        await takeTrace();
        callbacks.length = 0;
        await render(<SkewedScene key={offset} />);
        const box = getTestComponent(BOX_REF);
        await wait(DURATION + offset);
        scheduleOnUI(blockOneFrame, skewed.skew);
        await wait(BLOCK_MS + SETTLE_MS);
        rounds.push({
          offset,
          callbacks: [...callbacks],
          ...routeSummaryOf(eventsOf(await takeTrace(), box.getTag())),
        });
      }
      log('handover at the end', { rounds });
      expectOneCallbackOfEachStart(rounds);
    }
  );

  movingGeometryTest(
    'a removal that waits for its mount does not stop the move on screen',
    async () => {
      const rounds: (ReturnType<typeof routeSummaryOf> & {
        draws: number;
        lastPlaces: number[];
      })[] = [];
      for (let round = 0; round < 10; round++) {
        await render(<TwoMovesScene key={round} />);
        await wait(SETTLE_MS);
        const tag = getTestComponent(BOX_REF).getTag();
        const samples = await recordDrawnValues(
          tag,
          ['isAttached', ...PROPERTIES],
          async () => {
            twoMoves.move();
            await wait(100);
            scheduleOnUI(
              blockTwoFrames,
              twoMoves.removeFirst,
              twoMoves.removeSecond
            );
            await wait(2 * BLOCK_MS + SETTLE_MS);
          }
        );
        const places = samples
          .filter(({ values: [isAttached] }) => isAttached === 1)
          .map(({ values }) => leftOf(values.slice(1)));
        rounds.push({
          draws: places.length,
          lastPlaces: places.slice(-4),
          ...routeSummaryOf(eventsOf(await takeTrace(), tag)),
        });
      }
      log('removal that waits', { rounds });
      expect(
        rounds.map(
          ({ draws, starts, lastPlaces }) =>
            draws > 0 &&
            starts >= 1 &&
            lastPlaces.every((place) => place < END_LEFT / 2)
        )
      ).toBe(rounds.map(() => true));
    }
  );

  secondSurfaceTest(
    'moves beside the commits of another surface start in the mount of their final state',
    async () => {
      const surface = await startSurface(BusySurface);
      const events: TraceEvent[] = [];
      try {
        await render(<ManyBoxes />);
        await wait(SETTLE_MS);
        await takeTrace();
        callbacks.length = 0;
        busySurface.commits = 0;
        busySurface.isBusy = true;
        busySurface.commit();
        for (let round = 0; round < MOVES_PER_BOX; round++) {
          for (let box = 0; box < BOX_COUNT; box++) {
            manyBoxes.move(box);
            await wait(MOVE_GAP_MS);
          }
          events.push(...(await takeTrace()));
        }
        busySurface.isBusy = false;
        await wait(DURATION + SETTLE_MS);
      } finally {
        busySurface.isBusy = false;
        await surface.stop();
      }
      events.push(...(await takeTrace()));
      const rejected = events.filter(({ outcome }) => outcome === 'Rejected');
      log('moves beside commits', {
        commits: busySurface.commits,
        starts: countOf(events, 'LayoutStartPending'),
        admitted: countOf(events, 'ClientAdmitted'),
        rejected: rejected.map(({ reason }) => reason),
        refused: events
          .filter(({ startRefusal }) => startRefusal)
          .map(({ startRefusal }) => startRefusal),
        callbacks: callbacks.length,
        cancelled: callbacks.filter((result) => result.endsWith('false'))
          .length,
      });
      expect(busySurface.commits > 0).toBe(true);
      expect(countOf(events, 'LayoutStartPending')).toBe(
        BOX_COUNT * MOVES_PER_BOX
      );
      expect(rejected.length).toBe(0);
      expect(callbacks).toBe(
        Array.from({ length: BOX_COUNT * MOVES_PER_BOX }, () => 'many:true')
      );
    }
  );

  for (const kind of ['move', 'entering'] as const) {
    opacityWriteTest(
      `an opacity write while a start of a held ${kind} waits stays after the animation`,
      async () => {
        const orders: string[][] = [];
        const opacities: number[] = [];
        const routes: ReturnType<typeof routeSummaryOf>[] = [];
        for (let round = 0; round < 10 && orders.length < 5; round++) {
          await render(<WrittenScene key={round} kind={kind} />);
          await wait(SETTLE_MS);
          await takeTrace();
          writeOrder.steps.setBlocking([]);
          writeOrder.writtenAtMs.setBlocking(Number.NaN);
          scheduleOnUI(blockOneFrame, written.change, written.write);
          await wait(BLOCK_MS + DURATION + SETTLE_MS);
          if (writeOrder.steps.getBlocking()[0] === 'write') {
            continue;
          }
          const box = getTestComponent(BOX_REF);
          opacities.push((await sample(box.getTag(), 'Opacity')).model[0]);
          const events = eventsOf(await takeTrace(), box.getTag());
          orders.push(writeOrderOf(events));
          routes.push(routeSummaryOf(events));
        }
        log('opacity write', { kind, orders, opacities, routes });
        expect(orders.length).toBe(5);
        expect(orders).toBe(orders.map(() => ['commit', 'write', 'pull']));
        expect(opacities.map((opacity) => opacity.toFixed(2))).toBe(
          opacities.map(() => WRITTEN_OPACITY.toFixed(2))
        );
        expect(routes.map(({ starts }) => starts)).toBe(routes.map(() => 1));
      }
    );
  }

  for (const { place, entering } of [
    { place: 'with no other animation' },
    {
      place: 'in the delay of a fade',
      entering: FadeIn.delay(3 * DURATION).duration(DURATION),
    },
  ]) {
    scrollWriteTest(
      `a move ${place} ends at the opacity that a scroll event writes while its start waits`,
      async () => {
        const rounds: ScrollWriteRound[] = [];
        for (let round = 0; round < 5; round++) {
          await render(<View />);
          await wait(50);
          await render(<ScrollWrittenScene key={round} entering={entering} />);
          const tag = getTestComponent(BOX_REF).getTag();
          await wait(DURATION / 4);
          await takeTrace();
          callbacks.length = 0;
          writeOrder.steps.setBlocking([]);
          writeOrder.writtenAtMs.setBlocking(Number.NaN);
          const block = blockUIThread(BLOCK_MS);
          passFrames(3);
          scrollWritten.moveAndScroll();
          await block;
          await wait(DURATION + SETTLE_MS);
          const opacity = (await sample(tag, 'Opacity')).model[0];
          const events = eventsOf(await takeTrace(), tag);
          rounds.push({
            order: writeOrderOf(events),
            opacity,
            rejections: events
              .filter(({ outcome }) => outcome === 'Rejected')
              .map(({ reason }) => `${reason}`),
            callbacks: [...callbacks],
            ...routeSummaryOf(events),
          });
        }
        log('scroll write', { place, rounds });
        expect(rounds.map(({ order }) => order)).toBe(
          rounds.map(() => ['commit', 'write', 'pull'])
        );
        expect(
          rounds.map(({ starts, buildsWithNoNativeStart }) => [
            starts,
            buildsWithNoNativeStart,
          ])
        ).toBe(rounds.map(() => [1, 0]));
        expect(rounds.map(({ rejections }) => rejections)).toBe(
          rounds.map(() => [])
        );
        expect(rounds.map(({ callbacks: results }) => results)).toBe(
          rounds.map(() => ['hiding move:true'])
        );
        expect(rounds.map(({ opacity }) => opacity)).toBe(rounds.map(() => 0));
      }
    );
  }

  opacityWriteTest(
    'the later one of two opacity writes in a fade stays after it',
    async () => {
      const opacities: number[] = [];
      const routes: ReturnType<typeof routeSummaryOf>[] = [];
      for (let round = 0; round < 5; round++) {
        await render(<View />);
        await wait(50);
        await takeTrace();
        await render(<TwoWritesScene key={round} />);
        const box = getTestComponent(BOX_REF);
        await wait(DURATION / 4);
        scheduleOnUI(blockOneFrame, twoWrites.commit, twoWrites.write);
        await wait(BLOCK_MS + DURATION + SETTLE_MS);
        opacities.push((await sample(box.getTag(), 'Opacity')).model[0]);
        routes.push(routeSummaryOf(eventsOf(await takeTrace(), box.getTag())));
      }
      log('two opacity writes', { opacities, routes });
      expect(opacities.map((opacity) => opacity.toFixed(2))).toBe(
        opacities.map(() => WRITTEN_OPACITY.toFixed(2))
      );
      expect(routes.map(({ starts }) => starts)).toBe(routes.map(() => 1));
    }
  );

  test('an opacity commit in the last frames of a fade stays after it', async () => {
    const rounds: { offset: number; opacity: number; starts: number }[] = [];
    for (let offset = -90; offset <= 20; offset += 5) {
      await render(<View />);
      await wait(50);
      await takeTrace();
      await render(
        <CommittedFadeScene key={offset} committed={raceStyles.written} />
      );
      const tag = getTestComponent(BOX_REF).getTag();
      await wait(DURATION + offset);
      committedFade.toggle();
      await wait(SETTLE_MS);
      rounds.push({
        offset,
        opacity: (await sample(tag, 'Opacity')).model[0],
        starts: routeSummaryOf(eventsOf(await takeTrace(), tag)).starts,
      });
    }
    log('opacity commit at the end', { rounds });
    expect(rounds.map(({ opacity }) => opacity.toFixed(2))).toBe(
      rounds.map(() => WRITTEN_OPACITY.toFixed(2))
    );
    expect(rounds.map(({ starts }) => starts)).toBe(rounds.map(() => 1));
  });

  test('an opacity commit that equals the value in the delay of a fade stays after it', async () => {
    await render(
      <CommittedFadeScene
        entering={FadeIn.delay(DURATION).duration(DURATION)}
        committed={raceStyles.transparent}
      />
    );
    const tag = getTestComponent(BOX_REF).getTag();
    await wait(DURATION / 2);
    committedFade.toggle();
    await wait(2 * DURATION + SETTLE_MS);
    expect((await sample(tag, 'Opacity')).model).toBe([0]);
  });

  test('a view with a hidden back face that turns away in a fade has its opacity when it turns back', async () => {
    await render(<CommittedFadeScene committed={raceStyles.turnedAway} />);
    const tag = getTestComponent(BOX_REF).getTag();
    await wait(DURATION / 2);
    committedFade.toggle();
    await wait(DURATION + SETTLE_MS);
    committedFade.toggle();
    await wait(SETTLE_MS);
    expect((await sample(tag, 'Opacity')).model).toBe([1]);
  });

  movingGeometryTest(
    'a move that also changes the opacity in a fade draws no final place before its start',
    async () => {
      const moves: Move[] = [];
      for (let round = 0; round < 10; round++) {
        await render(<View />);
        await wait(50);
        await render(<MovedFadeScene key={round} />);
        const tag = getTestComponent(BOX_REF).getTag();
        await wait(DURATION / 4);
        moves.push(
          await recordMove(tag, START_LEFT, END_LEFT, async () => {
            movedFade.move();
            await wait(DURATION + SETTLE_MS);
          })
        );
      }
      report('move in a fade', moves);
      expect(faultsOf(moves)).toBe('');
      expect(moves.map(({ starts }) => starts)).toBe(moves.map(() => 1));
      expect(moves.map(({ callbacks: results }) => results)).toBe(
        moves.map(() => ['fade:false', 'fade move:true'])
      );
    }
  );

  movingGeometryTest(
    'a removal before the frame driver starts a native entering gives its callback one time',
    async () => {
      const rounds: HandoverRound[] = [];
      for (let round = 0; round < 5; round++) {
        await render(<View />);
        await wait(50);
        await takeTrace();
        callbacks.length = 0;
        await render(<HandedOverScene key={round} end="removal" />);
        const tag = getTestComponent(BOX_REF).getTag();
        await wait(DURATION / 4);
        scheduleOnUI(blockOneFrame, handedOver.skew);
        await wait(BLOCK_MS + DURATION + SETTLE_MS);
        rounds.push(await handoverRoundOf(tag));
      }
      log('removal after the handover', { rounds });
      expectOneCancelledNativeStart(rounds);
    }
  );

  secondSurfaceTest(
    'a surface stop before the frame driver starts a native entering gives its callback one time',
    async () => {
      const rounds: (HandoverRound & { isStoppedInBlock: boolean })[] = [];
      for (let round = 0; round < 5; round++) {
        await takeTrace();
        callbacks.length = 0;
        const surface = await startSurface(HandedOverSurface);
        handedOver.surface = surface;
        try {
          const tag = getTestComponent(BOX_REF).getTag();
          await wait(DURATION / 4);
          let isBlocked = true;
          let isStoppedInBlock = false;
          handedOver.onStop = () => {
            isStoppedInBlock = isBlocked;
          };
          const block = blockUIThread(BLOCK_MS);
          passFrames(3);
          handedOver.skew();
          await block;
          isBlocked = false;
          await wait(DURATION + SETTLE_MS);
          rounds.push({ ...(await handoverRoundOf(tag)), isStoppedInBlock });
        } finally {
          await surface.stop();
        }
      }
      log('surface stop after the handover', { rounds });
      expect(rounds.map(({ isStoppedInBlock }) => isStoppedInBlock)).toBe(
        rounds.map(() => true)
      );
      expectOneCancelledNativeStart(rounds);
    }
  );
});

type CallbackRound = ReturnType<typeof routeSummaryOf> & {
  offset: number;
  callbacks: string[];
};

function expectOneCallbackOfEachStart(rounds: CallbackRound[]) {
  expect(
    rounds.map(({ starts, callbacks: results }) => [starts, results.length])
  ).toBe(rounds.map(() => [1, 1]));
}

type ScrollWriteRound = ReturnType<typeof routeSummaryOf> & {
  order: string[];
  opacity: number;
  rejections: string[];
  callbacks: string[];
};

type HandoverRound = { starts: number; callbacks: string[] };

const handoverRoundOf = async (tag: number): Promise<HandoverRound> => ({
  starts: routeSummaryOf(eventsOf(await takeTrace(), tag)).starts,
  callbacks: [...callbacks],
});

function expectOneCancelledNativeStart(rounds: HandoverRound[]) {
  expect(rounds.map(({ starts }) => starts)).toBe(rounds.map(() => 1));
  expect(rounds.map(({ callbacks: results }) => results)).toBe(
    rounds.map(() => ['handed:false'])
  );
}

/**
 * The frame message of a blocked UI thread is then older than a message that
 * the JS thread posts after this call, so the frame comes first.
 */
function passFrames(count: number) {
  const end = performance.now() + count * FRAME_MS;
  let now = performance.now();
  while (now < end) {
    now = performance.now();
  }
}

const log = (caseName: string, result: object) =>
  console.log(`PUSH-MODEL | ${JSON.stringify({ caseName, ...result })}`);

const removed = { remove: () => {} };
const REMOVED_ENTERING = FadeIn.duration(DURATION).withCallback(
  callbackOf('removed')
);

function RemovedScene() {
  const [isMounted, setIsMounted] = useState(true);
  removed.remove = () => setIsMounted(false);
  const ref = useTestRef(BOX_REF);
  return (
    <View collapsable={false}>
      {isMounted && (
        <Animated.View
          ref={ref}
          entering={REMOVED_ENTERING}
          style={styles.box}
        />
      )}
    </View>
  );
}

const skewed = { skew: () => {} };
const SKEWED_ENTERING = SlideInLeft.duration(DURATION).withCallback(
  callbackOf('skewed')
);

/** The host plays no moving geometry of a view with a skew. */
function SkewedScene() {
  const [isSkewed, setIsSkewed] = useState(false);
  skewed.skew = () => setIsSkewed(true);
  return (
    <View collapsable={false}>
      <Animated.View
        ref={useTestRef(BOX_REF)}
        entering={SKEWED_ENTERING}
        style={[styles.box, isSkewed && raceStyles.skewed]}
      />
    </View>
  );
}

/**
 * The first block gives the pull of the second frame a request. The pull of the
 * second frame comes after the second block, and it has no mutation.
 */
function blockTwoFrames(first: () => void, second: () => void) {
  'worklet';
  blockOneFrame(first);
  requestAnimationFrame(() => blockOneFrame(second));
}

const twoMoves = {
  move: () => {},
  removeFirst: () => {},
  removeSecond: () => {},
};
const LONG_MOVE = LinearTransition.duration(6 * DURATION);

function TwoMovesScene() {
  const [left, setLeft] = useState(START_LEFT);
  const [hasFirst, setHasFirst] = useState(true);
  const [hasSecond, setHasSecond] = useState(true);
  twoMoves.move = () => setLeft(END_LEFT);
  twoMoves.removeFirst = () => setHasFirst(false);
  twoMoves.removeSecond = () => setHasSecond(false);
  const ref = useTestRef(BOX_REF);
  const style = [styles.box, { marginLeft: left }];
  return (
    <View collapsable={false} style={styles.container}>
      {hasSecond && (
        <Animated.View ref={ref} layout={LONG_MOVE} style={style} />
      )}
      {hasFirst && <Animated.View layout={LONG_MOVE} style={style} />}
    </View>
  );
}

const BOX_COUNT = 40;
const MOVES_PER_BOX = 25;
const MOVE_GAP_MS = 25;

const busySurface = { isBusy: false, commits: 0, commit: () => {} };

const NORMAL_PRIORITY = 3;
declare const nativeRuntimeScheduler: {
  unstable_scheduleCallback: (priority: number, task: () => void) => void;
};

function BusySurface() {
  const [count, setCount] = useState(0);
  busySurface.commit = () => setCount((previous) => previous + 1);
  React.useEffect(() => {
    if (busySurface.isBusy) {
      busySurface.commits++;
      nativeRuntimeScheduler.unstable_scheduleCallback(
        NORMAL_PRIORITY,
        busySurface.commit
      );
    }
  }, [count]);
  return (
    <View
      collapsable={false}
      style={{ width: 10 + (count % 10), height: 10 }}
    />
  );
}

const manyBoxes = { move: (_index: number) => {} };
const MANY_LAYOUT = linearOf('many');

function ManyBoxes() {
  const [lefts, setLefts] = useState<number[]>(() =>
    Array.from({ length: BOX_COUNT }, () => START_LEFT)
  );
  manyBoxes.move = (moved) =>
    setLefts((previous) =>
      previous.map((left, index) => (index === moved ? END_LEFT - left : left))
    );
  return (
    <View collapsable={false} style={styles.container}>
      {lefts.map((left, index) => (
        <Animated.View
          key={index}
          layout={MANY_LAYOUT}
          style={[raceStyles.small, { marginLeft: left }]}
        />
      ))}
    </View>
  );
}

const WRITTEN_OPACITY = 0.4;
const written = { change: () => {}, write: () => {} };

/**
 * On Android the UI runtime and the trace use the same clock, so the time of
 * the write is comparable with the time of a trace event.
 */
const writeOrder = {
  steps: createSynchronizable<string[]>([]),
  writtenAtMs: createSynchronizable(Number.NaN),
};

/** The pull of the frame records `LayoutStartPending` of the start. */
function writeOrderOf(events: TraceEvent[]) {
  const steps = writeOrder.steps.getBlocking();
  const pull = events.find(({ event }) => event === 'LayoutStartPending');
  if (pull === undefined) {
    return [...steps, 'no pull'];
  }
  return writeOrder.writtenAtMs.getBlocking() < pull.monotonicTimeMs
    ? [...steps, 'pull']
    : [...steps, 'no pull after the write'];
}

const WRITTEN_MOVE = linearOf('written');
const WRITTEN_ENTERING = FadeIn.duration(DURATION).withCallback(
  callbackOf('written')
);

type WrittenKind = 'move' | 'entering';

function WrittenScene({ kind }: { kind: WrittenKind }) {
  const [isChanged, setIsChanged] = useState(false);
  const opacity = useSharedValue(1);
  written.change = () => setIsChanged(true);
  written.write = () => {
    'worklet';
    writeOrder.steps.setBlocking((steps) => [...steps, 'write']);
    opacity.value = WRITTEN_OPACITY;
    writeOrder.writtenAtMs.setBlocking(performance.now());
  };
  useLayoutEffect(() => {
    if (isChanged) {
      writeOrder.steps.setBlocking((steps) => [...steps, 'commit']);
    }
  }, [isChanged]);
  return (
    <View collapsable={false} style={styles.container}>
      {(isChanged || kind === 'move') && (
        <WrittenBox
          kind={kind}
          opacity={opacity}
          left={isChanged ? END_LEFT : START_LEFT}
        />
      )}
    </View>
  );
}

function WrittenBox({
  kind,
  opacity,
  left,
}: {
  kind: WrittenKind;
  opacity: ReturnType<typeof useSharedValue<number>>;
  left: number;
}) {
  const followsOpacity = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      ref={useTestRef(BOX_REF)}
      layout={kind === 'move' ? WRITTEN_MOVE : undefined}
      entering={kind === 'entering' ? WRITTEN_ENTERING : undefined}
      style={[styles.box, { marginLeft: left }, followsOpacity]}
    />
  );
}

const scrollWritten = { moveAndScroll: () => {} };
const onHidingMoveEnd = callbackOf('hiding move');

function hidingMove(values: LayoutAnimationsValues): LayoutAnimation {
  'worklet';
  const timing = { duration: DURATION, easing: Easing.linear };
  return {
    initialValues: { originX: values.currentOriginX, opacity: 1 },
    animations: {
      originX: withTiming(values.targetOriginX, timing),
      opacity: withTiming(0, timing),
    },
    callback: onHidingMoveEnd,
  };
}

/**
 * React Native scrolls in the mount dispatch, and the event writes the opacity
 * in the same call. The animation of the last view pulls later in that frame,
 * before the commit of the written opacity.
 */
function ScrollWrittenScene({ entering }: { entering?: FadeIn }) {
  const [isMoved, setIsMoved] = useState(false);
  const isHidden = useSharedValue(false);
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  scrollWritten.moveAndScroll = () => {
    setIsMoved(true);
    scrollRef.current?.scrollTo({ y: 50, animated: false });
  };
  const onScroll = useAnimatedScrollHandler(() => {
    if (isHidden.value) {
      return;
    }
    writeOrder.steps.setBlocking((steps) => [...steps, 'write']);
    isHidden.value = true;
    writeOrder.writtenAtMs.setBlocking(performance.now());
  });
  useLayoutEffect(() => {
    if (isMoved) {
      writeOrder.steps.setBlocking((steps) => [...steps, 'commit']);
    }
  }, [isMoved]);
  const hiddenStyle = useAnimatedStyle(() =>
    isHidden.value ? { opacity: 0 } : {}
  );
  return (
    <View collapsable={false} style={styles.container}>
      <Animated.View
        ref={useTestRef(BOX_REF)}
        entering={entering}
        layout={hidingMove}
        style={[
          styles.box,
          { marginLeft: isMoved ? END_LEFT : START_LEFT },
          isMoved && raceStyles.committed,
          hiddenStyle,
        ]}
      />
      <Animated.ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        style={raceStyles.scrollWindow}>
        <View style={raceStyles.scrollContent} />
      </Animated.ScrollView>
      <Animated.View
        entering={FRAME_DRIVEN_ENTERING}
        style={[raceStyles.small, raceStyles.skewed]}
      />
    </View>
  );
}

const twoWrites = { commit: () => {}, write: () => {} };

function TwoWritesScene() {
  const [isCommitted, setIsCommitted] = useState(false);
  const isWritten = useSharedValue(false);
  twoWrites.commit = () => setIsCommitted(true);
  twoWrites.write = () => {
    'worklet';
    isWritten.value = true;
  };
  const writtenStyle = useAnimatedStyle(() =>
    isWritten.value ? { opacity: WRITTEN_OPACITY } : {}
  );
  return (
    <View collapsable={false}>
      <Animated.View
        ref={useTestRef(BOX_REF)}
        entering={WRITTEN_ENTERING}
        style={[styles.box, isCommitted && raceStyles.committed, writtenStyle]}
      />
    </View>
  );
}

const committedFade = { toggle: () => {} };

function CommittedFadeScene({
  entering = WRITTEN_ENTERING,
  committed,
}: {
  entering?: FadeIn;
  committed: ViewStyle;
}) {
  const [isCommitted, setIsCommitted] = useState(false);
  committedFade.toggle = () => setIsCommitted((previous) => !previous);
  return (
    <View collapsable={false}>
      <Animated.View
        ref={useTestRef(BOX_REF)}
        entering={entering}
        style={[styles.box, raceStyles.oneSided, isCommitted && committed]}
      />
    </View>
  );
}

const movedFade = { move: () => {} };
const MOVED_FADE = FadeIn.duration(2 * DURATION).withCallback(
  callbackOf('fade')
);
const FRAME_DRIVEN_ENTERING = SlideInLeft.duration(4 * DURATION);
const onFadeMoveEnd = callbackOf('fade move');

function moveInFade(values: LayoutAnimationsValues): LayoutAnimation {
  'worklet';
  const timing = { duration: DURATION, easing: Easing.linear };
  return {
    initialValues: { originX: values.currentOriginX, opacity: 1 },
    animations: {
      originX: withTiming(values.targetOriginX, timing),
      opacity: withTiming(WRITTEN_OPACITY, timing),
    },
    callback: onFadeMoveEnd,
  };
}

/**
 * The animation of the second view pulls in each frame. The JS thread is busy
 * between its commit and its pull, so a pull on the UI thread takes the
 * commit.
 */
function MovedFadeScene() {
  const [isMoved, setIsMoved] = useState(false);
  movedFade.move = () => setIsMoved(true);
  useLayoutEffect(() => {
    if (isMoved) {
      passFrames(3);
    }
  }, [isMoved]);
  return (
    <>
      <MarkedScene
        left={isMoved ? END_LEFT : START_LEFT}
        opacity={isMoved ? WRITTEN_OPACITY : 1}
        entering={MOVED_FADE}
        layout={moveInFade}
      />
      <Animated.View
        entering={FRAME_DRIVEN_ENTERING}
        style={[raceStyles.small, raceStyles.skewed]}
      />
    </>
  );
}

const handedOver = {
  surface: undefined as SecondSurface | undefined,
  skew: () => {},
  onStop: () => {},
};
const HANDED_OVER_ENTERING = SlideInLeft.duration(DURATION).withCallback(
  callbackOf('handed')
);

/** The JS task that gives the entering to the frame driver also ends the view. */
function HandedOverScene({ end }: { end: 'removal' | 'surface stop' }) {
  const [isSkewed, setIsSkewed] = useState(false);
  const [isMounted, setIsMounted] = useState(true);
  handedOver.skew = () => setIsSkewed(true);
  useLayoutEffect(() => {
    if (!isSkewed) {
      return;
    }
    if (end === 'removal') {
      setIsMounted(false);
    } else {
      handedOver.surface?.stop().then(handedOver.onStop).catch(console.error);
    }
  }, [isSkewed, end]);
  const ref = useTestRef(BOX_REF);
  return (
    <View collapsable={false}>
      {isMounted && (
        <Animated.View
          ref={ref}
          entering={HANDED_OVER_ENTERING}
          style={[styles.box, isSkewed && raceStyles.skewed]}
        />
      )}
    </View>
  );
}

const HandedOverSurface = () => <HandedOverScene end="surface stop" />;

const raceStyles = StyleSheet.create({
  committed: { opacity: 0.7 },
  written: { opacity: WRITTEN_OPACITY },
  transparent: { opacity: 0 },
  oneSided: { backfaceVisibility: 'hidden' },
  turnedAway: { transform: [{ rotateY: '180deg' }] },
  small: { width: 20, height: 5 },
  skewed: { transform: [{ skewX: '10deg' }] },
  scrollWindow: { height: 20, flexGrow: 0 },
  scrollContent: { height: 200 },
});
