/*
 * Each test that plays a case (`playCase`) has the method of the suite `native layout reference`, each box
 * on its own clock: each sample of the native box is on the declared timeline of its key at the time of the
 * sample from the origin of its command (statement A), each frame of the frame-driven twin and of the
 * frame driver on the native box is on a replay of the declared timeline at its frame time (statement B),
 * each captured value is on its track, and at the end the native box shows its model and the twin has the
 * same model. A check of a playback key count in such a test is for each row, by the time of the row
 * against the times of the trace. Each other test has state checks and trace checks at planned times.
 *
 * The twin timeline (`expectPairParity`, `expectRowsOnTwinTimeline`): each read of the native box during
 * the animation has its own sample time. The test finds the recorded frames of the frame-driven twin that
 * have the native value, and gives the time error of the read from the frame times that the read can show
 * (`nativeLayoutTwinTimeline.ts`). Apple asserts one display frame. Android prints the rows and keeps the old
 * pair comparison.
 *
 * Not proved: the distance of the two boxes at one instant, one common time for the values of one native
 * sample, the lag of the frame driver, the model of the native box while the frame driver has a position
 * track or a size track (the player has statement M only for the opacity and the transform), when a callback
 * comes, that a row comes in each part of a timeline. The pixels on screen, a device, and 120 Hz are not
 * tested.
 *
 * Not converted (a model comparison with a bound; each prints `MODEL-BOUND-ROW`): the shared transition tests
 * that compare the model of the container with a read of the source (a native X, a native size, a child of a
 * native X, a native transform; the container animation has no record), and the tests that call
 * `expectHiddenRoutesAgree` (two runs one after the other, each read at a fraction of the duration from its
 * own start, so no common time), and `a new initial value is the start value ...`: the two boxes start their
 * replacements from their own current values, and the gap of the two starts stays in the reads (measured). The
 * opacity of the exit in `an exit during a native X` keeps the old pair comparison: the exit of the twin has no
 * record.
 */
import React from 'react';
import type { ViewStyle } from 'react-native';
import { Platform, StyleSheet, View } from 'react-native';
import type {
  LayoutAnimationFunction,
  LayoutAnimationsValues,
} from 'react-native-reanimated';
import Animated, {
  Easing,
  FadeOut,
  SharedTransition,
  withTiming,
} from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import type {
  SharedPair,
  Leaves,
  PairProps,
  TargetSample,
  TraceEvent,
} from './nativeLayoutTestKit';
import {
  SharedScreens,
  BOX_REF,
  BOX_SIZE,
  callbacks,
  DURATION,
  END_LEFT,
  FRAME_BOX_REF,
  FRAME_MS,
  Pair,
  PAIR_DURATION,
  PAIR_CELL_HEIGHT,
  PAIR_LEFT,
  POSITION_TOLERANCE,
  hasNativeLayoutRoute,
  LAYOUT_DURATION,
  layoutOf,
  LONG_MOVE,
  mountScene,
  renderBox,
  sample,
  Scene,
  START_LEFT,
  takeTrace,
  takeTraceOf,
  movingGeometryTest,
  readFrameRecords,
  frameRecordedOf,
  resetFrameRecords,
} from './nativeLayoutTestKit';
import type { PairRead, TwinPair, TwinRest } from './nativeLayoutTwinTimeline';
import {
  expectKeptPair,
  expectOnTwinTimeline,
  positionReadsOf,
  twinPairOf,
  twinRestOf,
  twinShiftAt,
} from './nativeLayoutTwinTimeline';

/** Mounts a pair scene at rest with no frame records, and reads its twin. */
async function mountTwinScene(scene: Parameters<typeof render>[0]) {
  resetFrameRecords();
  const tag = await mountScene(scene);
  return { tag, twin: await twinPairOf(tag) };
}

/** The read of the `Opacity` sample of the native box. */
const opacityReadOf = (opacity: TargetSample, rest: TwinRest): PairRead => ({
  quantity: 'Opacity',
  t: opacity.monotonicTimeMs,
  native: opacity.presentation[0],
  rest,
});

/** A row of a model comparison that has no twin timeline. */
function logModelBound(
  caseName: string,
  quantity: string,
  error: number,
  bound: number,
  terms: string
) {
  console.log(
    [
      'MODEL-BOUND-ROW',
      caseName,
      quantity,
      error.toFixed(4),
      bound.toFixed(4),
      terms,
    ].join(' | ')
  );
}

const SHARED_SOURCE_REF = 'NativeLayoutContinuitySharedSource';
const SHARED_PARENT_REF = 'NativeLayoutContinuitySharedParent';
const SHARED: SharedPair = {
  sharedTag: 'native-layout-continuity',
  transition: SharedTransition.duration(PAIR_DURATION / 3),
};

function SharedParent({
  left,
  layout,
  transform,
  children,
}: React.PropsWithChildren<{
  left: number;
  layout: LayoutAnimationFunction;
  transform: ViewStyle['transform'];
}>) {
  const ref = useTestRef(SHARED_PARENT_REF);
  return (
    <Animated.View
      ref={ref}
      collapsable={false}
      layout={layout}
      style={[styles.sharedParent, { marginLeft: left, transform }]}>
      {children}
    </Animated.View>
  );
}

type SharedScreensProps = {
  left: number;
  width?: number;
  height?: number;
  opacity?: number;
  showTarget: boolean;
  layout: LayoutAnimationFunction;
  /** The parent of the source has the layout animation and the move. */
  movesParent?: boolean;
  /** For the view that has the layout animation. */
  transform?: ViewStyle['transform'];
};

function SharedLayoutScreens({
  left,
  width = BOX_SIZE,
  height = BOX_SIZE,
  opacity = 1,
  showTarget,
  layout,
  movesParent = false,
  transform,
}: SharedScreensProps) {
  const sourceRef = useTestRef(SHARED_SOURCE_REF);
  const source = (
    <Animated.View
      ref={sourceRef}
      sharedTransitionTag={SHARED.sharedTag}
      sharedTransitionStyle={SHARED.transition}
      layout={movesParent ? undefined : layout}
      style={[
        styles.sharedBox,
        { marginLeft: movesParent ? 0 : left, width, height, opacity },
        !movesParent && { transform },
      ]}
    />
  );
  return (
    <SharedScreens
      {...SHARED}
      showsTarget={showTarget}
      style={styles.sharedScreens}
      targetStyle={styles.sharedTarget}
      source={
        movesParent ? (
          <SharedParent left={left} layout={layout} transform={transform}>
            {source}
          </SharedParent>
        ) : (
          source
        )
      }
    />
  );
}

const EXIT_BOX_REF = 'NativeLayoutContinuityExitBox';
const ENDED_OPACITY = 0.5;
const EXIT_DURATION = LAYOUT_DURATION;
const iosTest = Platform.OS === 'ios' ? test : test.skip;

function moveWithEndedOpacity(values: LayoutAnimationsValues) {
  'worklet';
  return {
    initialValues: { originX: values.currentOriginX, opacity: 1 },
    animations: {
      originX: withTiming(values.targetOriginX, {
        duration: LAYOUT_DURATION,
        easing: Easing.linear,
      }),
      opacity: withTiming(ENDED_OPACITY, { duration: DURATION / 4 }),
    },
  };
}

function moveOnly(values: LayoutAnimationsValues) {
  'worklet';
  return {
    initialValues: { originX: values.currentOriginX },
    animations: {
      originX: withTiming(values.targetOriginX, {
        duration: LAYOUT_DURATION,
        easing: Easing.linear,
      }),
    },
  };
}

function ExitBox({
  left,
  layout,
  isMounted = true,
}: {
  left: number;
  layout: typeof moveOnly;
  isMounted?: boolean;
}) {
  const ref = useTestRef(EXIT_BOX_REF);
  return (
    <View style={styles.exitScene}>
      {isMounted && (
        <Animated.View
          ref={ref}
          layout={layout}
          exiting={FadeOut.duration(EXIT_DURATION).easing(Easing.linear)}
          style={[styles.exitBox, { left }]}
        />
      )}
    </View>
  );
}

describe('native layout continuity', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  for (const replacesGroup of [false, true]) {
    iosTest(
      `an exit starts from the ended opacity of a layout animation${replacesGroup ? ' that a newer one replaced' : ''}`,
      async () => {
        await render(
          <ExitBox left={START_LEFT} layout={moveWithEndedOpacity} />
        );
        const tag = getTestComponent(EXIT_BOX_REF).getTag();
        await render(<ExitBox left={END_LEFT} layout={moveWithEndedOpacity} />);
        await wait(DURATION / 2);
        const layout = replacesGroup ? moveOnly : moveWithEndedOpacity;
        if (replacesGroup) {
          await render(<ExitBox left={END_LEFT / 2} layout={layout} />);
          await wait(DURATION / 2);
        }
        const removedAtMs = performance.now();
        await render(
          <ExitBox left={END_LEFT} layout={layout} isMounted={false} />
        );
        await wait(2 * FRAME_MS);
        const exitStart = (await sample(tag, 'Opacity')).presentation[0];
        expect(performance.now() - removedAtMs).toBeWithinRange(
          0,
          DURATION / 2
        );
        expect(exitStart).toBeWithinRange(
          ENDED_OPACITY - 0.07,
          ENDED_OPACITY + 0.02
        );
        await wait(DURATION / 2);
        const laterExit = (await sample(tag, 'Opacity')).presentation[0];
        expect(laterExit).toBeWithinRange(0, exitStart - 0.03);
        await wait(EXIT_DURATION);
        await render(null);
      }
    );
  }

  // The native box and the frame-driven box get the same commits. The frame-driven box is the reference.
  const pairTags = () => ({
    nativeTag: getTestComponent(BOX_REF).getTag(),
    frameTag: getTestComponent(FRAME_BOX_REF).getTag(),
  });

  async function samplePair({ nativeTag, frameTag } = pairTags()) {
    const [position, opacity, framePosition, frameOpacity] = await Promise.all([
      sample(nativeTag, 'Position'),
      sample(nativeTag, 'Opacity'),
      sample(frameTag, 'Position'),
      sample(frameTag, 'Opacity'),
    ]);
    return {
      native: { position, opacity },
      x: position.presentation[0],
      y: position.presentation[1],
      opacity: opacity.presentation[0],
      frameX: framePosition.model[0],
      // The frame-driven box is one cell below the native box.
      frameY: framePosition.model[1] - PAIR_CELL_HEIGHT,
      frameOpacity: frameOpacity.model[0],
      playbacks: position.playbacks,
    };
  }

  async function renderPair(
    layouts: Pick<PairProps, 'nativeLayout' | 'frameLayout'>,
    opacity = 1
  ) {
    const { twin } = await mountTwinScene(
      <Pair left={START_LEFT} top={0} opacity={opacity} {...layouts} />
    );
    return twin;
  }

  const OPACITY_TOLERANCE = 0.01 + FRAME_MS / PAIR_DURATION;
  const ONE_FRAME_TERMS = `${POSITION_TOLERANCE} pt + one display frame of ${PAIR_LEFT} pt in ${PAIR_DURATION} ms`;

  type PairParity = {
    checkpoints: number;
    intervalMs: number;
    /** The bound of the old pair comparison of a position. */
    tolerance: number;
    /**
     * The native X starts its curve at the replaced value at the end of the
     * lead of a replacement: the replaced track moves up to this far in the
     * lead.
     */
    xStepPt?: number;
  };

  /**
   * A pair after the unmount that starts its exit: the tags and the values at
   * rest from before the unmount. The exit of the twin has no record, so the
   * opacity keeps the old pair comparison.
   */
  type PairExit = { tags: ReturnType<typeof pairTags>; rest: TwinRest };

  /**
   * The reads of the native box are on the twin timeline. Where the twin
   * timeline does not assert, the old pair comparison stays.
   */
  async function expectPairParity(
    caseName: string,
    twin: TwinPair,
    parity: PairParity,
    exit?: PairExit
  ) {
    const tags = exit?.tags ?? pairTags();
    const rest = exit?.rest ?? (await twinRestOf(tags.frameTag));
    const { reads, distances } = await readPairCheckpoints(tags, parity);
    expectOnTwinTimeline(
      caseName,
      twin,
      reads.flatMap(({ position, opacity }) => [
        ...positionReadsOf(position, rest).map((read) =>
          read.quantity === 'Position x'
            ? { ...read, stepPt: parity.xStepPt }
            : read
        ),
        ...(exit ? [] : [opacityReadOf(opacity, rest)]),
      ])
    );
    logModelBound(
      caseName,
      'Position',
      distances.position,
      parity.tolerance,
      ONE_FRAME_TERMS
    );
    logModelBound(
      caseName,
      'Opacity',
      distances.opacity,
      OPACITY_TOLERANCE,
      ONE_FRAME_TERMS
    );
    expectKeptPair(distances.position < parity.tolerance);
    if (exit) {
      expect(distances.opacity < OPACITY_TOLERANCE).toBe(true);
    } else {
      expectKeptPair(distances.opacity < OPACITY_TOLERANCE);
    }
  }

  /**
   * The old pair comparison on each platform, for a case whose twin starts a
   * replacement from another value than the native box: each box starts from
   * its own current value.
   */
  async function expectPairWithinBound(caseName: string, parity: PairParity) {
    const { distances } = await readPairCheckpoints(pairTags(), parity);
    const terms = `${ONE_FRAME_TERMS}; the twin starts from its last frame`;
    logModelBound(
      caseName,
      'Position',
      distances.position,
      parity.tolerance,
      terms
    );
    logModelBound(
      caseName,
      'Opacity',
      distances.opacity,
      OPACITY_TOLERANCE,
      terms
    );
    expect(distances.position < parity.tolerance).toBe(true);
    expect(distances.opacity < OPACITY_TOLERANCE).toBe(true);
  }

  /**
   * The samples of the native box at the checkpoints, and the largest distances
   * of the pair.
   */
  async function readPairCheckpoints(
    tags: ReturnType<typeof pairTags>,
    { checkpoints, intervalMs }: PairParity
  ) {
    const samples: Awaited<ReturnType<typeof samplePair>>[] = [];
    // The presentation layer shows a change of the playback after the next display frame.
    await wait(2 * FRAME_MS);
    for (let checkpoint = 0; checkpoint < checkpoints; checkpoint++) {
      samples.push(await samplePair(tags));
      await wait(intervalMs);
    }
    const records = readFrameRecords();
    const distances = { position: 0, opacity: 0 };
    for (const { native, x, y, opacity, ...frame } of samples) {
      const shiftOf = (read: TargetSample, target: string, key: string) =>
        read.playbacks.some((playback) => playback.target === target)
          ? twinShiftAt(records, 'frame', key, read.monotonicTimeMs)
          : 0;
      distances.position = Math.max(
        distances.position,
        Math.abs(
          x - frame.frameX - shiftOf(native.position, 'PositionX', 'originX')
        ),
        Math.abs(
          y - frame.frameY - shiftOf(native.position, 'PositionY', 'originY')
        )
      );
      distances.opacity = Math.max(
        distances.opacity,
        Math.abs(
          opacity -
            frame.frameOpacity -
            shiftOf(native.opacity, 'Opacity', 'opacity')
        )
      );
    }
    return { reads: samples.map(({ native }) => native), distances };
  }

  // The order of a stop that a pull decides, from the trace only. `FrameUpdateMounted` is in the first events
  // of a mount report and `LayoutMountReported` is its last event, so a stop between them ran in the call that
  // reports the mount of that pull. The client report comes later. A removal has no first event of its report:
  // its case proves that the stop is not after the report, and not that it is in the report. These cases do
  // not prove the pixels, the number of Core Animation commits, or a Release build: a screen recording with a
  // blocked main thread proves the pixels. A hide by a shared transition has no such case.
  async function stopOrderAfter(commit: Parameters<typeof render>[0]) {
    const tag = await renderBox({ layout: LONG_MOVE });
    await render(<Scene left={END_LEFT} layout={LONG_MOVE} />);
    await wait(LAYOUT_DURATION / 4);
    const [{ surfaceId, generation }] = (await takeTraceOf(tag)).filter(
      ({ event }) => event === 'TrackStarted'
    );
    await render(commit);
    await wait(LAYOUT_DURATION / 8);
    const isOfCommand = (event: TraceEvent) =>
      event.tag === tag &&
      event.generation === generation &&
      ['FrameUpdateMounted', 'TrackEnded', 'Ended', 'ClientEnded'].includes(
        event.event
      );
    return (await takeTrace())
      .filter(
        (event) =>
          event.surfaceId === surfaceId &&
          (isOfCommand(event) || event.event === 'LayoutMountReported')
      )
      .map(({ event, target, finished, outcome, transactionNumber }) =>
        [event, target, finished, outcome, transactionNumber]
          .filter((part) => part !== undefined)
          .join(':')
      );
  }

  movingGeometryTest(
    'the mount report of the first frame-driven update of a hand-over stops the native track',
    async () => {
      const frameDriven = layoutOf({
        originX: { duration: LAYOUT_DURATION, hasCallback: true },
      });
      const order = await stopOrderAfter(
        <Scene left={END_LEFT / 2} layout={frameDriven} />
      );
      const transaction = order[0]?.split(':')[2];
      expect(order.join(' > ')).toBe(
        `FrameUpdateMounted:PositionX:${transaction} > TrackEnded:PositionX:false > Ended:Cancelled > LayoutMountReported:${transaction} > ClientEnded:Cancelled`
      );
      await render(null);
    }
  );

  movingGeometryTest(
    'the mount report of the removal of a view stops its native track',
    async () => {
      const order = await stopOrderAfter(
        <Scene left={END_LEFT} layout={LONG_MOVE} isMounted={false} />
      );
      const transaction = order[2]?.split(':')[1];
      expect(order.join(' > ')).toBe(
        `TrackEnded:PositionX:false > Ended:Cancelled > LayoutMountReported:${transaction} > ClientEnded:Cancelled`
      );
      await render(null);
    }
  );

  /**
   * Mounts the source of a shared transition with a layout animation of its X
   * and of `extraLeaves`.
   */
  async function mountSharedSource(hasCallback: boolean, extraLeaves: Leaves) {
    const layout = frameRecordedOf(
      'hidden',
      layoutOf(
        { originX: { duration: PAIR_DURATION, hasCallback }, ...extraLeaves },
        { name: 'hidden' }
      )
    );
    const screens = (left: number, opacity: number, showTarget: boolean) => (
      <SharedLayoutScreens
        left={left}
        opacity={opacity}
        showTarget={showTarget}
        layout={layout}
      />
    );
    await render(screens(START_LEFT, 1, false));
    await wait(50);
    const tag = getTestComponent(SHARED_SOURCE_REF).getTag();
    await takeTrace();
    callbacks.length = 0;
    resetFrameRecords();
    return { tag, screens };
  }

  /**
   * The X that a hidden source shows. The source shows no opacity and has
   * `keys` playbacks.
   */
  async function sampleHiddenX(tag: number, keys = 0) {
    const opacity = await sample(tag, 'Opacity');
    expect(opacity.presentation[0]).toBe(0);
    expect(opacity.playbacks.length).toBe(keys);
    return (await sample(tag, 'Position')).presentation[0];
  }
});

const styles = StyleSheet.create({
  exitScene: {
    height: 2 * BOX_SIZE,
  },
  exitBox: {
    position: 'absolute',
    width: BOX_SIZE,
    height: BOX_SIZE,
    opacity: ENDED_OPACITY,
    backgroundColor: 'teal',
  },
  sharedScreens: {
    height: 300,
  },
  sharedParent: {
    width: BOX_SIZE,
    height: BOX_SIZE,
  },
  sharedBox: {
    width: BOX_SIZE,
    height: BOX_SIZE,
    backgroundColor: 'teal',
  },
  sharedTarget: {
    marginLeft: PAIR_LEFT / 2,
    marginTop: 150,
  },
});
