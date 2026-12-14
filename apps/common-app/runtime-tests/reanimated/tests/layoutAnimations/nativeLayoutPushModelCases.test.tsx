import React, { useLayoutEffect, useState } from 'react';
import { Modal, StyleSheet, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import {
  expect,
  getTestComponent,
  isViewMountedNatively,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import {
  commandsWithInvalidResults,
  growthOf,
  settledRead,
} from './nativeLayoutLifecycleKit';
import type { Move, SecondSurface } from './nativeLayoutPushModelKit';
import {
  BLOCK_MS,
  blockOneFrame,
  countOf,
  describePushModel,
  eventsOf,
  faultsOf,
  linearOf,
  MarkedScene,
  recordMove,
  report,
  routeSummaryOf,
  secondSurfaceTest,
  startSurface,
} from './nativeLayoutPushModelKit';
import type { BoxProps } from './nativeLayoutTestKit';
import {
  BOX_REF,
  callbackOf,
  callbacks,
  ClippingScrollView,
  DURATION,
  END_LEFT,
  mountScene,
  movingGeometryTest,
  START_LEFT,
  styles,
  takeTrace,
  takeTraceUntilSurfaceClosed,
} from './nativeLayoutTestKit';

const SETTLE_MS = 300;
const ROUNDS = 10;
const SURFACE_ROUNDS = 5;
const ENTERING_ROUNDS = 30;

describePushModel('native layout push model cases', () => {
  movingGeometryTest(
    'a pull that a scroll event starts inside the mount of the batch draws no final state with no start offset',
    async () => {
      const layout = linearOf('scroll');
      const tag = await mountScene(
        <ScrollsInMount left={START_LEFT} layout={layout} />
      );
      const moves: Move[] = [];
      for (let round = 0; round < ROUNDS; round++) {
        const [from, to] =
          round % 2 === 0 ? [START_LEFT, END_LEFT] : [END_LEFT, START_LEFT];
        moves.push(
          await recordMove(tag, from, to, async () => {
            await render(<ScrollsInMount left={to} layout={layout} />);
            await wait(DURATION + SETTLE_MS);
          })
        );
      }
      report('scroll in mount', moves);
      expect(faultsOf(moves)).toBe('');
      expect(moves.map((move) => move.callbacks)).toBe(
        moves.map(() => ['scroll:true'])
      );
    }
  );

  test(`${ENTERING_ROUNDS} entering views give their callback one time on each route`, async () => {
    const rounds: object[] = [];
    for (let round = 0; round < ENTERING_ROUNDS; round++) {
      await render(<View />);
      await wait(50 + round);
      await takeTrace();
      callbacks.length = 0;
      await render(
        <View collapsable={false}>
          <EnteringBox
            entering={FadeIn.duration(100).withCallback(callbackOf('in'))}
          />
        </View>
      );
      const tag = getTestComponent(BOX_REF).getTag();
      await wait(SETTLE_MS);
      const summary = routeSummaryOf(eventsOf(await takeTrace(), tag));
      rounds.push({ callbacks: [...callbacks], ...summary });
    }
    log('entering routes', { rounds });
    expect(
      rounds.map((round) => (round as { callbacks: string[] }).callbacks)
    ).toBe(rounds.map(() => ['in:true']));
  });

  for (const [parent, starts] of OVERTAKEN_PARENTS) {
    test(`a pull that overtakes the mount of an entering view with a ${parent} parent makes ${starts} native starts`, async () => {
      const rounds: object[] = [];
      for (let round = 0; round < ROUNDS; round++) {
        await render(<OvertakenScene key={round} parent={parent} />);
        await wait(SETTLE_MS);
        overtaken.grow();
        await wait(DURATION / 2);
        await takeTrace();
        callbacks.length = 0;
        scheduleOnUI(blockOneFrame, overtaken.insert);
        await wait(BLOCK_MS + DURATION + SETTLE_MS);
        const box = getTestComponent(BOX_REF);
        rounds.push({
          callbacks: [...callbacks],
          opacity: Number(await box.getAnimatedStyle('opacity')),
          ...routeSummaryOf(eventsOf(await takeTrace(), box.getTag())),
        });
      }
      log('overtaken entering', { parent, rounds });
      expect(
        rounds.map((round) => {
          const result = round as {
            callbacks: string[];
            opacity: number;
            starts: number;
          };
          return `${result.callbacks.join()} ${result.opacity} ${result.starts}`;
        })
      ).toBe(rounds.map(() => `overtaken:true 1 ${starts}`));
    });
  }

  test('an entering view that its scroll view clips is refused and gives its callback one time', async () => {
    const entering = FadeIn.duration(DURATION).withCallback(
      callbackOf('clipped')
    );
    await render(<ClippedScene />);
    await wait(SETTLE_MS);
    await takeTrace();
    callbacks.length = 0;
    await render(<ClippedScene entering={entering} />);
    const tag = getTestComponent(BOX_REF).getTag();
    await wait(DURATION + SETTLE_MS);
    const summary = routeSummaryOf(eventsOf(await takeTrace(), tag));
    log('clipped entering', { callbacks, ...summary });
    expect(callbacks).toBe(['clipped:true']);
    expect(summary.starts).toBe(0);
    expect(summary.route.includes('NotInWindow')).toBe(true);
  });

  movingGeometryTest(
    'a move in an open modal draws no final state with no start offset',
    async () => {
      const layout = linearOf('modal');
      const tag = await mountScene(
        <ModalScene left={START_LEFT} layout={layout} />
      );
      await wait(SETTLE_MS);
      const move = await recordMove(tag, START_LEFT, END_LEFT, async () => {
        await render(<ModalScene left={END_LEFT} layout={layout} />);
        await wait(DURATION + SETTLE_MS);
      });
      report('modal move', [move]);
      expect(move.fault).toBe('');
      expect(move.callbacks).toBe(['modal:true']);
      expect(move.starts).toBe(1);
    }
  );

  test('an entering view of a modal that opens gives its callback one time and ends visible', async () => {
    const rounds: object[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      await render(null);
      await wait(100);
      await takeTrace();
      callbacks.length = 0;
      await render(
        <EnteringModal
          entering={FadeIn.duration(DURATION).withCallback(callbackOf('open'))}
        />
      );
      const box = getTestComponent(BOX_REF);
      await wait(DURATION + SETTLE_MS);
      rounds.push({
        callbacks: [...callbacks],
        opacity: Number(await box.getAnimatedStyle('opacity')),
        ...routeSummaryOf(eventsOf(await takeTrace(), box.getTag())),
      });
    }
    log('modal entering', { rounds });
    expect(
      rounds.map((round) => {
        const { callbacks: results, opacity } = round as {
          callbacks: string[];
          opacity: number;
        };
        return `${results.join()} ${opacity}`;
      })
    ).toBe(rounds.map(() => 'open:true 1'));
  });

  test('a modal that closes in a move leaves no view', async () => {
    const layout = linearOf('closed');
    const tag = await mountScene(
      <ModalScene left={START_LEFT} layout={layout} />
    );
    await wait(SETTLE_MS);
    await render(<ModalScene left={END_LEFT} layout={layout} />);
    await wait(100);
    await render(<View />);
    await wait(DURATION + SETTLE_MS);
    const events = eventsOf(await takeTrace(), tag);
    const isLeft = await isViewMountedNatively(tag);
    log('modal close', { callbacks, isLeft, ...routeSummaryOf(events) });
    expect(isLeft).toBe(false);
    expect(callbacks).toBe(['closed:false']);
    expect(commandsWithInvalidResults(events)).toBe('');
  });

  for (const [kind, result] of [
    ['move', 'held:false'],
    ['entering', 'held:false'],
    ['exit', 'held:true'],
  ] as const) {
    test(`a removal in the JS task that starts a held ${kind} leaves no view and no state`, async () => {
      const caseName = `held ${kind}, removal`;
      const before = await settledRead(caseName, 'before');
      const rounds = [];
      for (let round = 0; round < ROUNDS; round++) {
        await render(<HeldScene key={round} kind={kind} />);
        await wait(100);
        await takeTrace();
        callbacks.length = 0;
        heldTags.length = 0;
        startHeldChange();
        await wait(DURATION + SETTLE_MS);
        const events = await takeTrace();
        const areLeft = await Promise.all(heldTags.map(isViewMountedNatively));
        rounds.push({
          callbacks: [...callbacks],
          tags: heldTags.length,
          left: areLeft.filter(Boolean).length,
          starts: countOf(eventsOf(events, heldTags[0]), 'LayoutStartPending'),
          unfinished: commandsWithInvalidResults(events),
        });
      }
      log(caseName, { rounds });
      expect(
        rounds.map(({ tags, left, unfinished, callbacks: results }) => {
          return `${tags} ${left} ${unfinished} ${results.length <= 1}`;
        })
      ).toBe(rounds.map(() => '1 0  true'));
      const startedRounds = rounds.filter(({ starts }) => starts > 0);
      expect(startedRounds.map((round) => round.callbacks)).toBe(
        startedRounds.map(() => [result])
      );
      expect(growthOf(before, await settledRead(caseName, 'after'))).toBe('');
    });
  }

  secondSurfaceTest(
    'a surface that stops in the JS task that starts a held move keeps no state',
    async () => {
      const caseName = 'held move, surface stop';
      const before = await settledRead(caseName, 'before');
      const rounds: object[] = [];
      for (let round = 0; round < SURFACE_ROUNDS; round++) {
        const surface = await startSurface(StoppedSurface);
        stoppedSurface.surface = surface;
        try {
          await wait(SETTLE_MS);
          const tag = getTestComponent(BOX_REF).getTag();
          await takeTrace();
          callbacks.length = 0;
          stoppedSurface.move();
          const closing = await takeTraceUntilSurfaceClosed(surface.id);
          await wait(DURATION + SETTLE_MS);
          const events = [...closing, ...(await takeTrace())].filter(
            (event) => event.surfaceId === surface.id
          );
          rounds.push({
            closes: countOf(events, 'SurfaceClosed'),
            isLeft: await isViewMountedNatively(tag),
            // The close drops a start that waits for its mount, so the host does not get it.
            unfinished: commandsWithInvalidResults(
              events.filter(({ event }) => event !== 'LayoutStartPending')
            ),
            callbacks: [...callbacks],
            starts: countOf(events, 'LayoutStartPending'),
          });
        } finally {
          await surface.stop();
        }
      }
      log(caseName, { rounds });
      expect(
        rounds.map((round) => {
          const { closes, isLeft, unfinished } = round as {
            closes: number;
            isLeft: boolean;
            unfinished: string;
          };
          return `${closes > 0} ${isLeft} ${unfinished}`;
        })
      ).toBe(rounds.map(() => 'true false '));
      expect(
        rounds.map((round) => (round as { callbacks: string[] }).callbacks)
      ).toBe(
        rounds.map((round) =>
          Array((round as { starts: number }).starts).fill('held:false')
        )
      );
      expect(growthOf(before, await settledRead(caseName, 'after'))).toBe('');
    }
  );

  movingGeometryTest(
    'a builder that throws shows the end and stops no later move',
    async () => {
      const tag = await mountScene(
        <MarkedScene left={START_LEFT} layout={throwingBuilder} />
      );
      const moves: Move[] = [];
      await expect(async () => {
        moves.push(
          await recordMove(tag, START_LEFT, END_LEFT, async () => {
            await render(
              <MarkedScene left={END_LEFT} layout={throwingBuilder} />
            );
            await wait(DURATION);
          })
        );
      }).toThrow(BUILDER_ERROR);
      moves.push(
        await recordMove(tag, END_LEFT, START_LEFT, async () => {
          await render(
            <MarkedScene left={START_LEFT} layout={linearOf('after')} />
          );
          await wait(DURATION + SETTLE_MS);
        })
      );
      report('builder that throws', moves);
      expect(moves.map(({ lastLeft }) => lastLeft)).toBe([
        END_LEFT,
        START_LEFT,
      ]);
      expect(moves.map(({ starts }) => starts)).toBe([0, 1]);
      expect(callbacks).toBe(['after:true']);
    }
  );

  movingGeometryTest(
    'a callback that throws keeps no other callback and no state',
    async () => {
      const caseName = 'callback that throws';
      const before = await settledRead(caseName, 'before');
      await render(<ThrowingCallbackScene left={START_LEFT} />);
      await wait(SETTLE_MS);
      callbacks.length = 0;
      await expect(async () => {
        await render(<ThrowingCallbackScene left={END_LEFT} />);
        await wait(DURATION + SETTLE_MS);
      }).toThrow(CALLBACK_ERROR);
      log(caseName, { callbacks });
      expect(callbacks).toBe(['beside:true']);
      expect(growthOf(before, await settledRead(caseName, 'after'))).toBe('');
    }
  );
});

const log = (caseName: string, result: object) =>
  console.log(`PUSH-MODEL | ${JSON.stringify({ caseName, ...result })}`);

const SCROLL_OFFSET = 50;

/** A new `contentOffset` calls `onScroll` in the mount of its batch. */
function ScrollsInMount(box: BoxProps) {
  const offset = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    offset.value = event.contentOffset.y;
  });
  const followsOffset = useAnimatedStyle(() => ({
    width: 10 + offset.value,
  }));
  return (
    <View>
      <Animated.ScrollView
        style={caseStyles.scroll}
        onScroll={onScroll}
        contentOffset={{
          x: 0,
          y: box.left === START_LEFT ? 0 : SCROLL_OFFSET,
        }}>
        <View style={caseStyles.scrolled} />
      </Animated.ScrollView>
      <Animated.View style={[caseStyles.follower, followsOffset]} />
      <MarkedScene {...box} />
    </View>
  );
}

type EnteringProps = {
  entering?: React.ComponentProps<typeof Animated.View>['entering'];
};

function ClippedScene({ entering }: EnteringProps) {
  return (
    <ClippingScrollView style={caseStyles.scroll}>
      <View style={caseStyles.beforeClipped} />
      {entering ? <EnteringBox entering={entering} /> : <View />}
    </ClippingScrollView>
  );
}

type OvertakenParent = 'mounted' | 'new' | 'new clipping';
const OVERTAKEN_PARENTS: [OvertakenParent, number][] = [
  ['mounted', 1],
  ['new', 1],
  ['new clipping', 0],
];

const overtaken = { grow: () => {}, insert: () => {} };

/**
 * The size change of the sibling plays on the frame driver, so each of its
 * frames pulls.
 */
function OvertakenScene({ parent }: { parent: OvertakenParent }) {
  const [isLarge, setIsLarge] = useState(false);
  const [hasBox, setHasBox] = useState(false);
  overtaken.grow = () => setIsLarge(true);
  overtaken.insert = () => setHasBox(true);
  const box = <EnteringBox entering={OVERTAKEN_ENTERING} />;
  return (
    <View collapsable={false} style={styles.container}>
      <Animated.View
        layout={OVERTAKING_GROWTH}
        style={[caseStyles.follower, { width: isLarge ? 200 : 100 }]}
      />
      {hasBox && parent === 'mounted' && box}
      {hasBox && parent === 'new' && <View collapsable={false}>{box}</View>}
      {hasBox && parent === 'new clipping' && (
        <ClippingScrollView style={caseStyles.scroll}>{box}</ClippingScrollView>
      )}
    </View>
  );
}

const OVERTAKING_GROWTH = LinearTransition.duration(4 * DURATION);
const OVERTAKEN_ENTERING = FadeIn.duration(DURATION).withCallback(
  callbackOf('overtaken')
);

function EnteringBox({ entering }: EnteringProps) {
  return (
    <Animated.View
      ref={useTestRef(BOX_REF)}
      entering={entering}
      style={styles.box}
    />
  );
}

function ModalScene(box: BoxProps) {
  return (
    <Modal visible transparent>
      <MarkedScene {...box} />
    </Modal>
  );
}

function EnteringModal({ entering }: EnteringProps) {
  return (
    <Modal visible transparent>
      <EnteringBox entering={entering} />
    </Modal>
  );
}

const heldTags: number[] = [];
let startHeldChange = () => {};

type HeldKind = 'move' | 'entering' | 'exit';
type HeldPhase = 'before' | 'held' | 'removed';

function HeldScene({ kind }: { kind: HeldKind }) {
  const [phase, setPhase] = useState<HeldPhase>('before');
  startHeldChange = () => setPhase('held');
  const isBoxMounted = {
    move: phase !== 'removed',
    entering: phase === 'held',
    exit: phase === 'before',
  }[kind];
  useLayoutEffect(() => {
    if (kind !== 'entering' && phase === 'before') {
      heldBoxTag.value = getTestComponent(BOX_REF).getTag();
    }
    if (phase === 'held') {
      heldTags.push(
        kind === 'entering'
          ? getTestComponent(BOX_REF).getTag()
          : heldBoxTag.value
      );
      setPhase('removed');
    }
  }, [kind, phase]);
  const isParentMounted = phase !== 'removed' || kind !== 'exit';
  return (
    <View>
      {isParentMounted && (
        <View collapsable={false} style={styles.container}>
          {isBoxMounted && (
            <HeldBox
              kind={kind}
              left={phase === 'before' ? START_LEFT : END_LEFT}
            />
          )}
        </View>
      )}
    </View>
  );
}

function HeldBox({ kind, left }: { kind: HeldKind; left: number }) {
  return (
    <Animated.View
      ref={useTestRef(BOX_REF)}
      layout={kind === 'move' ? HELD_MOVE : undefined}
      entering={kind === 'entering' ? HELD_ENTERING : undefined}
      exiting={kind === 'exit' ? HELD_EXIT : undefined}
      style={[styles.box, { marginLeft: left }]}
    />
  );
}

const heldBoxTag = { value: 0 };
const HELD_MOVE = linearOf('held');
const HELD_ENTERING = FadeIn.duration(DURATION).withCallback(
  callbackOf('held')
);
const HELD_EXIT = FadeOut.duration(DURATION).withCallback(callbackOf('held'));

const BUILDER_ERROR = 'The builder of the move throws.';
const CALLBACK_ERROR = 'The callback of the move throws.';

const throwingBuilder = () => {
  'worklet';
  throw new Error(BUILDER_ERROR);
};
const THROWING_CALLBACK = LinearTransition.duration(DURATION).withCallback(
  () => {
    'worklet';
    throw new Error(CALLBACK_ERROR);
  }
);
const BESIDE_THROWING = linearOf('beside');

function ThrowingCallbackScene({ left }: { left: number }) {
  const style = [styles.box, { marginLeft: left }];
  return (
    <View collapsable={false} style={styles.container}>
      <Animated.View layout={THROWING_CALLBACK} style={style} />
      <Animated.View layout={BESIDE_THROWING} style={style} />
    </View>
  );
}

const stoppedSurface = {
  surface: undefined as SecondSurface | undefined,
  move: () => {},
};

function StoppedSurface() {
  const [left, setLeft] = useState(START_LEFT);
  stoppedSurface.move = () => setLeft(END_LEFT);
  useLayoutEffect(() => {
    if (left === END_LEFT) {
      stoppedSurface.surface?.stop().catch(console.error);
    }
  }, [left]);
  return (
    <Animated.View
      ref={useTestRef(BOX_REF)}
      layout={HELD_MOVE}
      style={[styles.box, { marginLeft: left }]}
    />
  );
}

const caseStyles = StyleSheet.create({
  scroll: { height: 60, width: 300 },
  scrolled: { height: 400 },
  follower: { height: 10 },
  beforeClipped: { height: 2000 },
});
