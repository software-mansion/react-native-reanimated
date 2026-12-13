/*
 * Method: a test that plays a case (`playCase`) has statements A and B of `native layout reference`: each
 * sample of the native box is on the declared timeline of its key at its own sample time from the origin of
 * its command, and each frame of the frame driver is on a replay of the declared timeline. A test with its
 * own scene has statement A for its planned reads (`expectNativeOnTimeline`: a read with no check is a
 * `READ-UNCHECKED` row, and each target has a `TIMELINE` row) and statement B for its frame records
 * (`expectFramesOnTimeline`). An end report and a callback have a lower bound: one display frame before
 * the declared end. A test of the first frames (`isOnTimeline`) has a value check of one read with its own
 * band of two display frames. Each other statement is a state check or a trace check at a planned time.
 *
 * Not proved: the distance of the two boxes at one instant, the lag of the frame driver, one common start
 * of the two boxes, how late an end report or a callback comes, the gap of two callbacks, a native value
 * in the first 18 ms of a track that starts at a value that the view did not show, the count of checked
 * planned reads. Within the read band, the platform edge hold and a native segment that keeps its start
 * value or shows its end value early are not distinguished. Pixels, a device, and 120 Hz are not tested.
 *
 * A test of `native layout entering and a clip of its view` plays a case with a clip: statement A to the
 * scroll call, statement B for the two boxes, and statement M after the frame driver took the native box
 * (its model is on its own recorded frames). Its value checks at the planned parts use the first row at or
 * after the part, with the declared value of the time of that row. Two claims of that block stay on the
 * wall clock: the gap of the two callbacks, and the time from the removal report to the first frame of the
 * frame driver. The shared transition test waits for its callback and has the lower bound only.
 */
import React from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Dimensions, View } from 'react-native';
import type {
  ComplexAnimationBuilder,
  EasingFunction,
  EntryAnimationsValues,
} from 'react-native-reanimated';
import Animated, {
  Easing,
  FadeIn,
  SlideInLeft,
  withDelay,
  withTiming,
  ZoomIn,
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
  ModelTarget,
  Place,
  Played,
  PlannedRead,
  ReferenceCase,
} from './nativeLayoutReferencePlay';
import {
  expectFrameRecords,
  expectModelOnFrames,
  expectNoKeyAfterTransfer,
  expectReference,
  play,
  sampleTargets,
} from './nativeLayoutReferencePlay';
import type {
  AnimationSource,
  Band,
  Leaf,
  ScalarKey,
  TargetSample,
  Track,
} from './nativeLayoutTestKit';
import {
  takeTraceOfPair,
  waitUntil,
  twoFramesOf,
  isNear,
  VALUE_TOLERANCE,
  sortedCallbacks,
  BOX_REF,
  BOX_SIZE,
  callbackOf,
  callbacks,
  callbackTimeOf,
  callbackTimes,
  centerOf,
  FRAME_BOX_REF,
  FRAME_MS,
  hasNativeLayoutRoute,
  isHostEvent,
  middleOf,
  narrowClockOffset,
  namedBuilderCalls,
  REMOVES_TRACKS_OUT_OF_WINDOW,
  resetCallbacks,
  resetFrameRecords,
  frameDrivenOf,
  frameRecordedOf,
  DEFAULT_EASING,
  styles,
  summarize,
  summarizeEnd,
  takeTrace,
  nativeCasesOf,
  movingGeometryTest,
  callbackFrameFaultOf,
  declaredDurationOf,
  firstFrameTimeAtOrAfter,
  REFUSES_OPACITY_UNDER_FILTER,
  sample,
} from './nativeLayoutTestKit';

type AnimatedViewProps = React.ComponentProps<typeof Animated.View>;
type BoxAnimations = Pick<AnimatedViewProps, 'entering' | 'layout' | 'exiting'>;
type Timing = { durationMs?: number; delayMs?: number };
type Pair = { native: BoxAnimations; frame: BoxAnimations };
type Declared = Pick<ReferenceCase, 'leaves' | 'operations'>;

type EnteringCase = {
  pairOf: (timing?: Timing) => Pair;
  tracks: Track[];
  /** The preset of the two boxes. A case with none has a custom function. */
  create?: () => ComplexAnimationBuilder;
  /** What the animation declares for a timing. */
  declaredOf: (leaf: Leaf) => Declared;
  easing?: Leaf['easing'];
};

const CLOCK_REF = 'NativeLayoutEnteringClock';
const ENTER_DURATION = 2000;
const BOX_LEFT = 20;
const MOVED_LEFT = 120;
const WINDOW_WIDTH = Dimensions.get('window').width;
const CUSTOM_OPACITY = 0.2;
const CUSTOM_OFFSET = -80;

const OPACITY: Track = {
  sampleTarget: 'Opacity',
  traceTarget: 'Opacity',
  from: 0,
  to: 1,
};
const SLIDE: Track = {
  sampleTarget: 'Position',
  traceTarget: 'PositionX',
  from: centerOf(BOX_LEFT) - WINDOW_WIDTH,
  to: centerOf(BOX_LEFT),
};
const SCALE: Track = {
  sampleTarget: 'Transform',
  traceTarget: 'Transform',
  from: 0,
  to: 1,
};

const timed = (
  builder: ComplexAnimationBuilder,
  { durationMs = ENTER_DURATION, delayMs }: Timing
) =>
  delayMs === undefined
    ? builder.duration(durationMs)
    : builder.duration(durationMs).delay(delayMs);

/**
 * The native box has a linear easing, or the default easing when
 * `hasDefaultEasing` is set. Its twin is frame-driven on the same curve.
 */
const presetPairOf =
  (create: () => ComplexAnimationBuilder, hasDefaultEasing = false) =>
  (timing: Timing = {}): Pair => {
    const native = timed(create(), timing).withCallback(callbackOf('native'));
    const frame = timed(create(), timing).withCallback(callbackOf('frame'));
    return {
      native: {
        entering: hasDefaultEasing ? native : native.easing(Easing.linear),
      },
      frame: {
        entering: frameDrivenOf(
          hasDefaultEasing ? frame : frame.easing(Easing.linear)
        ),
      },
    };
  };

const customEnteringOf = (
  name: string,
  easing: EasingFunction,
  { durationMs = ENTER_DURATION, delayMs }: Timing
) => {
  const callback = callbackOf(name);
  return (values: EntryAnimationsValues) => {
    'worklet';
    const animate = (toValue: number) => {
      'worklet';
      const timing = withTiming(toValue, { duration: durationMs, easing });
      return delayMs === undefined ? timing : withDelay(delayMs, timing);
    };
    return {
      initialValues: {
        opacity: CUSTOM_OPACITY,
        originX: values.targetOriginX + CUSTOM_OFFSET,
      },
      animations: {
        opacity: animate(1),
        originX: animate(values.targetOriginX),
      },
      callback,
    };
  };
};

const customPairOf = (timing: Timing = {}): Pair => ({
  native: { entering: customEnteringOf('native', Easing.linear, timing) },
  frame: {
    entering: frameDrivenOf(customEnteringOf('frame', Easing.linear, timing)),
  },
});

const fadePairOf = presetPairOf(() => new FadeIn());

const FADE: EnteringCase = {
  pairOf: fadePairOf,
  tracks: [OPACITY],
  create: () => new FadeIn(),
  declaredOf: (leaf) => ({
    leaves: { opacity: { ...leaf, initial: 0, to: 1 } },
  }),
};
const SLIDE_IN_LEFT: EnteringCase = {
  pairOf: presetPairOf(() => new SlideInLeft()),
  tracks: [SLIDE],
  create: () => new SlideInLeft(),
  declaredOf: (leaf) => ({
    leaves: { originX: { ...leaf, initial: -WINDOW_WIDTH } },
  }),
};
const ZOOM: EnteringCase = {
  pairOf: presetPairOf(() => new ZoomIn()),
  tracks: [SCALE],
  create: () => new ZoomIn(),
  declaredOf: (leaf) => ({ leaves: {}, operations: [['scale', 0, 1, leaf]] }),
};

const CASES: Record<string, EnteringCase> = {
  FadeIn: FADE,
  SlideInLeft: SLIDE_IN_LEFT,
  ZoomIn: ZOOM,
  'a custom function': {
    pairOf: customPairOf,
    tracks: [
      { ...OPACITY, from: CUSTOM_OPACITY },
      { ...SLIDE, from: centerOf(BOX_LEFT) + CUSTOM_OFFSET },
    ],
    declaredOf: (leaf) => ({
      leaves: {
        opacity: { ...leaf, initial: CUSTOM_OPACITY, to: 1 },
        originX: { ...leaf, initial: CUSTOM_OFFSET },
      },
    }),
  },
};

/** The cases whose native box has the tracks of the default easing. */
const DEFAULT_EASING_CASES: Record<string, EnteringCase> = {
  'FadeIn with the default easing': {
    ...FADE,
    pairOf: presetPairOf(() => new FadeIn(), true),
    tracks: [{ ...OPACITY, easing: DEFAULT_EASING }],
    easing: 'default',
  },
  'SlideInLeft with the default easing': {
    ...SLIDE_IN_LEFT,
    pairOf: presetPairOf(() => new SlideInLeft(), true),
    tracks: [{ ...SLIDE, easing: DEFAULT_EASING }],
    easing: 'default',
  },
  'ZoomIn with the default easing': {
    ...ZOOM,
    pairOf: presetPairOf(() => new ZoomIn(), true),
    tracks: [{ ...SCALE, easing: DEFAULT_EASING }],
    easing: 'default',
  },
};

const TIMELINE_CASES = { ...CASES, ...DEFAULT_EASING_CASES };

const PLACE: Place = { left: BOX_LEFT, top: 0 };

/** The case of `native layout reference` of an entering case with a timing. */
function referenceOf(
  { create, declaredOf, easing: easingOfCase }: EnteringCase,
  timing: Timing & Pick<Leaf, 'easing'> = {}
): ReferenceCase {
  const {
    durationMs = ENTER_DURATION,
    delayMs,
    easing = easingOfCase,
  } = timing;
  return {
    flow: 'entering',
    ...declaredOf({ duration: durationMs, delay: delayMs, easing }),
    places: [undefined, PLACE],
    totalMs: Math.max(0, delayMs ?? 0) + durationMs,
    builder:
      create &&
      (() => {
        const builder = timed(create(), timing);
        return easing === 'default'
          ? builder
          : builder.easing(easing ?? Easing.linear);
      }),
  };
}

type BoxProps = BoxAnimations & {
  refName: string;
  left?: number;
  style?: StyleProp<ViewStyle>;
};

function EnteringBox({
  refName,
  left = BOX_LEFT,
  style,
  ...animations
}: BoxProps) {
  const ref = useTestRef(refName);
  return (
    <Animated.View
      ref={ref}
      {...animations}
      style={[styles.box, { marginLeft: left }, style]}
    />
  );
}

type PairProps = Pair & {
  isMounted?: boolean;
  left?: number;
  style?: StyleProp<ViewStyle>;
  /** Each box is in two views that React flattens. */
  isInFlattenedViews?: boolean;
};

function Clock() {
  const clockRef = useTestRef(CLOCK_REF);
  return <View ref={clockRef} collapsable={false} />;
}

function PairCells({
  native,
  frame,
  isMounted = false,
  isInFlattenedViews = false,
  ...box
}: PairProps) {
  const cellOf = (animations: BoxAnimations, refName: string) => {
    const mountedBox = isMounted && (
      <EnteringBox {...box} {...animations} refName={refName} />
    );
    return (
      <View style={styles.pairCell}>
        {isInFlattenedViews ? (
          <View>
            <View>{mountedBox}</View>
          </View>
        ) : (
          mountedBox
        )}
      </View>
    );
  };
  return (
    <>
      {cellOf(native, BOX_REF)}
      {cellOf(frame, FRAME_BOX_REF)}
    </>
  );
}

function EnteringPair(pair: PairProps) {
  return (
    <View>
      <Clock />
      <PairCells {...pair} />
    </View>
  );
}

type Entered = {
  nativeTag: number;
  frameTag: number;
  clock: Band;
  startMs: number;
};

const recordedOf = (
  box: string,
  { entering, ...animations }: BoxAnimations
) => ({
  ...animations,
  entering: frameRecordedOf(box, entering as AnimationSource),
});

/** Mounts the scene with no box, then the two boxes in one commit. */
async function enter(
  pair: PairProps,
  Scene: React.ComponentType<PairProps> = EnteringPair
): Promise<Entered> {
  const recorded = {
    ...pair,
    native: recordedOf('native', pair.native),
    frame: recordedOf('frame', pair.frame),
  };
  resetFrameRecords();
  await render(<Scene {...recorded} />);
  await wait(300);
  const clock = await narrowClockOffset(getTestComponent(CLOCK_REF).getTag());
  await takeTrace();
  resetCallbacks();
  namedBuilderCalls.length = 0;
  const startMs = performance.now();
  await render(<Scene {...recorded} isMounted />);
  return {
    nativeTag: getTestComponent(BOX_REF).getTag(),
    frameTag: getTestComponent(FRAME_BOX_REF).getTag(),
    clock,
    startMs,
  };
}

/** The samples of the native box for `keys` at each time from the mount. */
async function sampleAt(
  entered: Pick<Entered, 'nativeTag' | 'startMs'>,
  keys: ScalarKey[],
  timesMs: number[]
) {
  const reads: PlannedRead[] = [];
  for (const plannedMs of timesMs) {
    await waitUntil(entered, plannedMs);
    reads.push({
      samples: await sampleTargets(
        entered.nativeTag,
        keys.map(({ target }) => target)
      ),
      opensCycle: true,
    });
  }
  return reads;
}

type FrameResiduals = ReturnType<typeof expectFrameRecords>;

/**
 * The computed end of the frame driver on a box, on the animation clock: the
 * latest end of its leaves. The end of a leaf is the computed start of its last
 * phase plus the declared duration of that phase.
 */
const frameEndOf = (residuals: FrameResiduals, box: string) =>
  Math.max(
    ...residualsOf(residuals, box).map(
      ([{ timeline }, { startMs, startsLateMs }]) =>
        startMs +
        declaredDurationOf(timeline) +
        startsLateMs[startsLateMs.length - 1]
    )
  );

function residualsOf(residuals: FrameResiduals, box: string) {
  const ofBox = [...residuals].filter(([{ record }]) => record.box === box);
  if (ofBox.length === 0) {
    throw new Error(`The frame driver has no record of the box ${box}.`);
  }
  return ofBox;
}

const startOf = (tracks: Track[]) =>
  [
    'LayoutStartPending',
    'LayoutStartMounted',
    'Received',
    ...tracks.map(({ traceTarget }) => `TrackStarted:${traceTarget}`),
    'Admitted',
  ].join(' > ');

/** `summarizeEnd` of a native command that played each track to its end. */
const startAndEndOf = (tracks: Track[]) =>
  [
    ...tracks.map(({ traceTarget }) => `TrackEnded:${traceTarget}:true`),
    startOf(tracks),
    'Ended:Finished:None',
  ].join(' > ');

/**
 * Plays a case on the native box and on its frame-driven twin, with statements
 * A and B of `native layout reference`. At the end the native box shows its
 * model, and the twin has the model of the native box.
 */
async function playCase(caseName: string, referenceCase: ReferenceCase) {
  const played = await play(referenceCase);
  const reads = expectReference(caseName, referenceCase, played);
  for (const [target, { presentation, model }] of Object.entries(
    played.end!.native
  )) {
    model.forEach((value, index) => {
      expect(isNear(presentation[index], value)).toBe(true);
      expect(isNear(played.end!.frame[target].model[index], value)).toBe(true);
    });
  }
  return { ...played, reads };
}

/**
 * The native command of the tracks starts and plays each track to its end. The
 * end report of each track comes no more than one display frame before the
 * declared end, from the origin of the command, and so does each callback.
 */
function expectPlayedToEnd(played: Played, tracks: Track[], totalMs: number) {
  const { events, tracks: playedTracks } = played;
  expect(summarizeEnd(events)).toBe(startAndEndOf(tracks));
  const originMs = middleOf(playedTracks[0].origin);
  for (const track of playedTracks) {
    expect(track.played.to - originMs > totalMs - FRAME_MS).toBe(true);
  }
  expectNoEarlyCallback(played, totalMs);
}

/**
 * The callback of the native box comes no more than one display frame before
 * the declared end, from the origin of its command. The callback of the twin
 * runs in the first frame at or after the computed end of its frame record.
 */
function expectNoEarlyCallback(played: Played, totalMs: number) {
  const { tracks, clockOffset } = played;
  const earliestMs = totalMs - FRAME_MS;
  const nativeMs =
    callbackTimeOf('native').emittedMs +
    middleOf(clockOffset) -
    middleOf(tracks[0].origin);
  expect(
    nativeMs > earliestMs
      ? ''
      : `no early callback: the callback of the native box was emitted ${nativeMs.toFixed(3)} ms after the origin of its command, not after ${earliestMs.toFixed(3)} ms`
  ).toBe('');
  const twinEndMs = frameEndOf(expectFrameRecords(played), 'frame');
  console.log(
    `CALLBACK-FRAME | twin | callback frame minus the first frame at the computed end ${(callbackTimeOf('frame').frameTimeMs - firstFrameTimeAtOrAfter(twinEndMs)).toFixed(3)} ms`
  );
  expect(callbackFrameFaultOf('frame', twinEndMs)).toBe('');
}

/** The React Native runtime got no callback before a time from the first commit. */
function expectNoCallbackBefore({ startMs }: Played, plannedMs: number) {
  for (const box of ['native', 'frame']) {
    const receivedMs = callbackTimeOf(box).receivedMs - startMs;
    expect(
      receivedMs > plannedMs
        ? ''
        : `no callback before ${plannedMs.toFixed(3)} ms: the React Native runtime got the callback of the ${box} box ${receivedMs.toFixed(3)} ms after the first commit`
    ).toBe('');
  }
}

/** The case with a checkpoint at which the React Native runtime has no callback. */
const withNoCallbackAt = (
  referenceCase: ReferenceCase,
  atMs: number
): ReferenceCase => ({
  ...referenceCase,
  checkpoint: { atMs, run: () => expect(callbacks.length).toBe(0) },
});

describe('native layout entering', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  for (const [caseName, enteringCase] of nativeCasesOf(TIMELINE_CASES)) {
    const { pairOf, tracks } = enteringCase;

    test(`${caseName} agrees with the frame driver, ends at the model, and gives its callback true one time`, async () => {
      const played = await playCase(
        caseName,
        withNoCallbackAt(referenceOf(enteringCase), 0.75 * ENTER_DURATION)
      );
      expect(
        played.reads
          .filter(
            ({ sampled, timeMs, tracks: [{ origin }] }) =>
              sampled.playbacks.length < tracks.length &&
              timeMs < middleOf(origin) + ENTER_DURATION - FRAME_MS
          )
          .map(
            ({ target, sampled, timeMs, tracks: [{ origin }] }) =>
              `${sampled.playbacks.length} keys of ${target} at ${timeMs - middleOf(origin)} ms`
          )
          .join()
      ).toBe('');
      expectNoCallbackBefore(played, 0.75 * ENTER_DURATION);
      expectPlayedToEnd(played, tracks, ENTER_DURATION);
      await render(null);
    });
  }
});

describe('native layout entering and a later change of the view', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  const LAYOUT_DURATION = 1000;
  const CHANGE_AT = 0.3 * ENTER_DURATION;

  /** The planned reads of the native box of `keys` in the layout animation. */
  async function moveAt30Percent(
    { native, frame }: Pair,
    keys: ScalarKey[] = [],
    fractions: number[] = []
  ) {
    const pair = {
      native,
      frame: {
        ...frame,
        layout:
          frame.layout &&
          frameRecordedOf('frame', frame.layout as AnimationSource),
      },
    };
    const entered = await enter(pair);
    await waitUntil(entered, CHANGE_AT);
    const enterEvents = (await takeTraceOfPair(entered)).native;
    const moveStartMs = performance.now();
    await render(<EnteringPair {...pair} isMounted left={MOVED_LEFT} />);
    const moved = { ...entered, startMs: moveStartMs };
    const reads = await sampleAt(
      moved,
      keys,
      fractions.map((fraction) => fraction * LAYOUT_DURATION)
    );
    return { entered, moved, enterEvents, reads };
  }

  const unplayableStyles: {
    styleName: string;
    presetName: string;
    style: ViewStyle;
    tolerance: number;
    testOf: typeof movingGeometryTest;
  }[] = [
    {
      styleName: 'a transform origin',
      presetName: 'ZoomIn',
      style: { transformOrigin: 'top left' },
      tolerance: (BOX_SIZE / 2) * twoFramesOf(SCALE, ENTER_DURATION),
      testOf: movingGeometryTest,
    },
    {
      styleName: 'an opacity filter',
      presetName: 'FadeIn',
      style: { filter: [{ opacity: 0.5 }] },
      tolerance: twoFramesOf(OPACITY, ENTER_DURATION),
      testOf: REFUSES_OPACITY_UNDER_FILTER ? test : test.skip,
    },
  ];
  for (const {
    styleName,
    presetName,
    style,
    tolerance,
    testOf,
  } of unplayableStyles) {
    testOf(
      `${styleName} at 30 % of ${presetName} on a view with no layout animation gives the group to the frame driver: the native view shows what the frame-driven view shows, and each callback gets true one time`,
      async () => {
        const { pairOf, tracks } = CASES[presetName];
        const target = tracks[0].sampleTarget;
        const pair = pairOf();
        const entered = await enter(pair);
        await waitUntil(entered, CHANGE_AT);
        expect((await sample(entered.nativeTag, target)).playbacks.length).toBe(
          1
        );
        await render(<EnteringPair {...pair} isMounted style={style} />);
        await waitUntil(entered, 0.5 * ENTER_DURATION);
        const [native, frame] = await Promise.all([
          sample(entered.nativeTag, target),
          sample(entered.frameTag, target),
        ]);
        expect(native.playbacks.length).toBe(0);
        native.presentation.forEach((value, index) => {
          expect(isNear(value, frame.presentation[index], tolerance)).toBe(
            true
          );
        });

        await waitUntil(entered, ENTER_DURATION + 300);
        expect(sortedCallbacks()).toBe('frame:true,native:true');
        await render(null);
      }
    );
  }
});

describe('native layout entering and a clip of its view', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  /** The times of a clip test, from the first commit. */
  type ClipTimes = { clipMs: number; hiddenMs: number; shownMs: number };

  /**
   * Plays a case whose boxes a scroll clips at `clipMs` and brings back at
   * `hiddenMs`. The React Native runtime has no callback at `shownMs`.
   */
  async function playClip(
    caseName: string,
    referenceCase: ReferenceCase,
    { clipMs, hiddenMs, shownMs }: ClipTimes
  ) {
    const played = await playCase(
      caseName,
      withNoCallbackAt(
        { ...referenceCase, clip: { atMs: clipMs, backAtMs: hiddenMs } },
        shownMs
      )
    );
    expectNoCallbackBefore(played, shownMs);
    return played;
  }

  /** The row of a value that is not near its expected value. */
  const farRow = (
    statement: string,
    value: number,
    expected: number,
    tolerance = VALUE_TOLERANCE
  ) =>
    `${statement}: ${value} is ${Math.abs(value - expected)} from ${expected}, tolerance ${tolerance}`;

  /** The computed start of each record of the frame driver on the native box. */
  const nativeStartsOf = (played: Played) =>
    [...expectFrameRecords(played)].flatMap(([{ record }, { startMs }]) =>
      record.box === 'native' ? [startMs] : []
    );

  /**
   * The platform removed the track of the native box, and the frame driver
   * plays the box to the declared end: the box has no playback key, its model
   * is on the frames of the frame driver (statement M), and those frames are on
   * the timeline that starts less than one display frame from the origin of the
   * native command. Each builder ran one time.
   */
  function expectHandOver(
    caseName: string,
    played: Played,
    track: Track,
    target: ModelTarget,
    totalMs: number
  ) {
    const { events, tracks, clockOffset, frameRecords, endKeys } = played;
    expect(
      summarize(
        events.filter(
          (event) => event.event !== 'FrameUpdateMounted' && isHostEvent(event)
        )
      )
    ).toBe(
      `${startOf([track])} > TrackEnded:${target}:false > Ended:Interrupted:PlatformRemoved`
    );
    expectNoKeyAfterTransfer(played, target);
    expectModelOnFrames(caseName, played, target);
    const originMs = middleOf(tracks[0].origin) - middleOf(clockOffset);
    const starts = nativeStartsOf(played);
    expect(
      starts.length > 0
        ? ''
        : `frame records of the native box: ${starts.length}, not more than 0`
    ).toBe('');
    for (const startMs of starts) {
      expect(
        Math.abs(startMs - originMs) < FRAME_MS
          ? ''
          : `start of a frame record of the native box: the computed start ${startMs.toFixed(3)} ms is ${(startMs - originMs).toFixed(3)} ms after the origin ${originMs.toFixed(3)} ms of the native command, bound ${FRAME_MS.toFixed(3)} ms`
      ).toBe('');
    }
    expectNoEarlyCallback(played, totalMs);
    expect(
      Math.abs(callbackTimes.native - callbackTimes.frame) < 4 * FRAME_MS
        ? ''
        : `callback gap: the React Native runtime got the callback of the native box at ${callbackTimes.native.toFixed(3)} ms and the callback of the twin at ${callbackTimes.frame.toFixed(3)} ms, ${(callbackTimes.native - callbackTimes.frame).toFixed(3)} ms later, bound ${(4 * FRAME_MS).toFixed(3)} ms`
    ).toBe('');
    for (const box of ['native', 'frame']) {
      expect(frameRecords.filter((record) => record.box === box).length).toBe(
        endKeys.length
      );
    }
  }

  /**
   * Where the platform removes the tracks of a view out of its window, the
   * hand-over (`expectHandOver`). Elsewhere the native command plays each track
   * to its end (`expectPlayedToEnd`), and the callbacks of the two boxes come
   * within 4 display frames.
   */
  function expectClipOutcome(
    caseName: string,
    played: Played,
    track: Track,
    target: ModelTarget,
    totalMs: number
  ) {
    if (REMOVES_TRACKS_OUT_OF_WINDOW) {
      expectHandOver(caseName, played, track, target, totalMs);
      return;
    }
    expectPlayedToEnd(played, [track], totalMs);
    expect(
      Math.abs(callbackTimes.native - callbackTimes.frame) < 4 * FRAME_MS
        ? ''
        : `callback gap: the React Native runtime got the callback of the native box at ${callbackTimes.native.toFixed(3)} ms and the callback of the twin at ${callbackTimes.frame.toFixed(3)} ms, ${(callbackTimes.native - callbackTimes.frame).toFixed(3)} ms later, bound ${(4 * FRAME_MS).toFixed(3)} ms`
    ).toBe('');
  }

  /**
   * The first sample of a target of the native box at or after a time from the
   * origin of its command, with its own time from that origin.
   */
  function sampleFrom(
    { rows, tracks: [{ origin }] }: Played,
    target: ModelTarget,
    fromMs: number
  ) {
    const elapsedOf = ({ monotonicTimeMs }: TargetSample) =>
      monotonicTimeMs - middleOf(origin);
    const taken = rows
      .map(({ row }) => row.native[target])
      .find((each) => elapsedOf(each) >= fromMs);
    if (!taken) {
      throw new Error(
        `The case has no row from ${fromMs} ms after its origin.`
      );
    }
    return { ...taken, elapsedMs: elapsedOf(taken) };
  }

  /** The trace of the native box has only frame updates after a sample. */
  function expectOnlyFrameUpdatesAfter(
    { events }: Played,
    { monotonicTimeMs }: TargetSample
  ) {
    expect(
      summarize(
        events.filter(
          (event) =>
            event.event !== 'FrameUpdateMounted' &&
            event.monotonicTimeMs > monotonicTimeMs
        )
      )
    ).toBe('');
  }

  /**
   * After the transfer, a sample of the native box shows its model: each cell
   * of the presentation is near that cell of the model of the same sample.
   */
  function expectShowsModel(
    { presentation, model, elapsedMs }: ReturnType<typeof sampleFrom>,
    fromMs: number,
    tolerance: number,
    cells = [0]
  ) {
    for (const cell of cells) {
      expect(
        isNear(presentation[cell], model[cell], tolerance)
          ? ''
          : farRow(
              `presentation cell ${cell} against the model of the same sample ${elapsedMs.toFixed(3)} ms after the origin (first row from ${fromMs} ms)`,
              presentation[cell],
              model[cell],
              tolerance
            )
      ).toBe('');
    }
  }

  const afterDelayName = `a clip of the view after the delay of its native entering group ended: ${REMOVES_TRACKS_OUT_OF_WINDOW ? 'the frame driver continues' : 'the native track plays on'} the animation at the value of its timeline`;
  test(afterDelayName, async () => {
    const timing = { durationMs: 1000, delayMs: 500 };
    const played = await playClip(afterDelayName, referenceOf(FADE, timing), {
      clipMs: 800,
      hiddenMs: 1000,
      shownMs: 1250,
    });
    expectClipOutcome(afterDelayName, played, OPACITY, 'Opacity', 1500);
    if (!REMOVES_TRACKS_OUT_OF_WINDOW) {
      await render(null);
      return;
    }
    const hidden = sampleFrom(played, 'Opacity', 1000);
    expectOnlyFrameUpdatesAfter(played, hidden);
    for (const [sample, fromMs] of [
      [hidden, 1000],
      [sampleFrom(played, 'Opacity', 1250), 1250],
    ] as const) {
      expectShowsModel(sample, fromMs, twoFramesOf(OPACITY, timing.durationMs));
    }
    await render(null);
  });
});
