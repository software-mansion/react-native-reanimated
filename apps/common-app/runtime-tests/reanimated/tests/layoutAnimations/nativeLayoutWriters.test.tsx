/*
 * Each test that plays a case (`playCase`) has the method of the suite `native layout reference`, each box
 * on its own clock: each sample of the native box is on the declared timeline of its key at the time of the
 * sample from the origin of its command (statement A), and each frame of the frame-driven twin and of the
 * frame driver on the native box is on a replay of the declared timeline at its frame time (statement B).
 * A check of a playback key count or of a model in such a test is for each row, by the time of the row
 * against the times of the trace. Each other test has state checks and trace checks at planned times.
 *
 * Not proved: the distance of the two boxes at one instant, the lag of the frame driver, the in-flight
 * curve of a CSS writer that the frame loop plays, the model of the native box while the frame driver has
 * a position track (the player has statement M only for the opacity and the transform), when a callback
 * comes. The pixels on screen, a device, and 120 Hz are not tested.
 *
 * Each test that calls `readPair` puts each native position on the twin timeline: the time error of the native
 * value against the recorded frames of the frame-driven twin, from the frame times that the read can show
 * (`nativeLayoutTwinTimeline.ts`). Apple asserts one display frame. Android prints the rows and keeps the pair
 * comparison of two display frames.
 *
 * Not converted (the old pair comparison at planned times):
 * the test that calls `sampleOpacityPair`. It compares two frame-driven boxes, not a native route with its twin.
 */

import { StyleSheet, View } from 'react-native';
import type { LayoutAnimationFunction } from 'react-native-reanimated';
import Animated from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import { hasNativeCSSTransitions } from '../nativeAnimationObservation';
import type { PairProps } from './nativeLayoutTestKit';
import {
  takeTransferTrace,
  waitUntil,
  CLIPPED_OFFSET,
  scrollClippingViewTo,
  sortedCallbacks,
  ClippingScrollView,
  BOX_REF,
  BOX_SIZE,
  DURATION,
  FRAME_BOX_REF,
  END_LEFT,
  FRAME_MS,
  frameRecordedOf,
  hasNativeLayoutRoute,
  layoutOf,
  sample,
  isNear,
  LAID_OUT_TOLERANCE,
  mountScene,
  Pair,
  PAIR_CELL_HEIGHT,
  PAIR_LEFT,
  POSITION_TOLERANCE,
  REMOVES_TRACKS_OUT_OF_WINDOW,
  readFrameRecords,
  resetFrameRecords,
  routeOf,
  sampleOpacity,
  sampleRows,
  START_LEFT,
  takeTraceOf,
  waitForCallbacks,
  movingGeometryTest,
} from './nativeLayoutTestKit';
import type { PairRead, TwinPair } from './nativeLayoutTwinTimeline';
import {
  expectOnTwinTimeline,
  twinPairOf,
  twinRestOf,
} from './nativeLayoutTwinTimeline';

const WRITER_REF = 'NativeLayoutWriterBox';
const CSS_DURATION = 6 * DURATION;

type WriterProps = {
  left: number;
  top?: number;
  opacity?: number;
  backgroundColor?: string;
  layout: LayoutAnimationFunction;
  cssDuration?: number;
  cssProperty?: 'opacity' | 'backgroundColor';
  opacityAnimation?: 'infinite' | 'once' | 'once-with-fill';
  refName?: string;
};

const OPACITY_KEYFRAMES = { from: { opacity: 0.2 }, to: { opacity: 0.8 } };
const OPACITY_LOOP = {
  animationName: OPACITY_KEYFRAMES,
  animationDuration: CSS_DURATION,
  animationTimingFunction: 'linear',
  animationIterationCount: 'infinite',
  animationDirection: 'alternate',
} as const;

function CSSBox({
  left,
  top = 0,
  opacity = 1,
  backgroundColor = 'teal',
  layout,
  cssDuration,
  cssProperty = 'opacity',
  opacityAnimation,
  refName = WRITER_REF,
}: WriterProps) {
  const ref = useTestRef(refName);
  return (
    <View style={styles.container}>
      <Animated.View
        ref={ref}
        layout={layout}
        style={[
          styles.box,
          { marginLeft: left, marginTop: top, opacity, backgroundColor },
          cssDuration !== undefined && {
            transitionProperty: cssProperty,
            transitionDuration: cssDuration,
            transitionTimingFunction: 'linear',
          },
          opacityAnimation === 'infinite' && OPACITY_LOOP,
          (opacityAnimation === 'once' ||
            opacityAnimation === 'once-with-fill') && {
            animationName: OPACITY_KEYFRAMES,
            animationDuration: DURATION,
            animationTimingFunction: 'linear',
            animationFillMode:
              opacityAnimation === 'once' ? 'none' : 'forwards',
          },
        ]}
      />
    </View>
  );
}

/** A scroll to `CLIPPED_OFFSET` takes the two boxes out of the window. */
function ClippedPair(pair: PairProps) {
  return (
    <ClippingScrollView style={styles.scroll}>
      <Pair {...pair} />
      <View style={styles.scrollFiller} />
    </ClippingScrollView>
  );
}

describe('native layout animations and other writers of the view', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }
  const hasNativeCSS = hasNativeCSSTransitions;
  const testWithNativeCSS = hasNativeCSS ? movingGeometryTest : () => {};

  for (const cssRoute of ['frame loop', 'platform'] as const) {
    testWithNativeCSS(
      `a new CSS target starts from the shown opacity when the CSS transition plays on the ${cssRoute}`,
      async () => {
        const layout = layoutOf(
          {
            originX: { duration: DURATION, onlyWhenChanged: true },
            opacity: { duration: DURATION, initial: 0.9, to: 0.2 },
          },
          { name: 'css-route' }
        );
        const left = cssRoute === 'frame loop' ? END_LEFT : START_LEFT;
        const tag = await mountScene(
          <CSSBox
            left={START_LEFT}
            opacity={1}
            layout={layout}
            cssDuration={CSS_DURATION}
          />,
          WRITER_REF
        );
        await render(
          <CSSBox
            left={START_LEFT}
            opacity={0.2}
            layout={layout}
            cssDuration={CSS_DURATION}
          />
        );
        await wait(CSS_DURATION / 6);
        if (cssRoute === 'frame loop') {
          await render(
            <CSSBox
              left={left}
              opacity={0.2}
              layout={layout}
              cssDuration={CSS_DURATION}
            />
          );
        }
        await wait(DURATION + 150);

        const before = await sampleOpacity(tag);
        expect(before.keys > 0).toBe(cssRoute === 'platform');
        expect(before.presentation > 0.4).toBe(true);
        await render(
          <CSSBox
            left={left}
            opacity={0.9}
            layout={layout}
            cssDuration={CSS_DURATION}
          />
        );
        const after = await sampleRows(tag, 6, FRAME_MS / 2);
        const largestStep = Math.max(
          ...after.map(({ presentation }) =>
            Math.abs(presentation - before.presentation)
          )
        );
        console.log(
          `RuntimeTestsCSSRouteStart ${JSON.stringify({ cssRoute, before, after, largestStep })}`
        );
        expect(largestStep < 0.1).toBe(true);
        expect(after[after.length - 1].keys > 0).toBe(true);

        await wait(CSS_DURATION + 200);
        expect(isNear((await sampleOpacity(tag)).presentation, 0.9)).toBe(true);
        await render(null);
      }
    );
  }
});

describe('a native layout group whose tracks the platform removes', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  type Clipped = {
    nativeTag: number;
    frameTag: number;
    twin: TwinPair;
    startMs: number;
  };

  /** Mounts the pair, then renders `moved`. */
  async function move(mounted: PairProps, moved: PairProps): Promise<Clipped> {
    resetFrameRecords();
    await mountScene(<ClippedPair {...mounted} />);
    const nativeTag = getTestComponent(BOX_REF).getTag();
    const frameTag = getTestComponent(FRAME_BOX_REF).getTag();
    const twin = await twinPairOf(nativeTag);
    const startMs = performance.now();
    await render(<ClippedPair {...moved} />);
    return { nativeTag, frameTag, twin, startMs };
  }

  async function readBox(tag: number) {
    const [x, y, opacity] = await Promise.all([
      sample(tag, 'PositionX'),
      sample(tag, 'PositionY'),
      sample(tag, 'Opacity'),
    ]);
    return {
      x: x.model[0],
      y: y.model[0],
      opacity: opacity.model[0],
      shownX: x.presentation[0],
      shownY: y.presentation[0],
      shownOpacity: opacity.presentation[0],
      keys: x.playbacks.length,
      timeMs: {
        x: x.monotonicTimeMs,
        y: y.monotonicTimeMs,
        opacity: opacity.monotonicTimeMs,
      },
    };
  }

  /** The frame-driven box is the reference. It is one cell below the native box. */
  async function readPair({ nativeTag, frameTag }: Clipped) {
    const [native, frame] = await Promise.all([
      readBox(nativeTag),
      readBox(frameTag),
    ]);
    return { native, frame: { ...frame, y: frame.y - PAIR_CELL_HEIGHT } };
  }

  async function expectOnClippedTwin(
    caseName: string,
    { frameTag, twin }: Clipped,
    reads: Omit<PairRead, 'rest'>[]
  ) {
    const rest = await twinRestOf(frameTag);
    expectOnTwinTimeline(
      caseName,
      twin,
      reads.map((read) => ({ ...read, rest }))
    );
  }

  /** Damping ratio 1, natural frequency 7/s: it settles in about 1767 ms. */
  const SLOW_SPRING = { stiffness: 49, damping: 14, mass: 1 };
  const SLOW_SPRING_MS = 1770;

  if (REMOVES_TRACKS_OUT_OF_WINDOW) {
    movingGeometryTest(
      'a clip of the view gives a native spring track to the frame driver, and the first frame-driven value of the view continues from the native value',
      async () => {
        const layoutOfBox = (box: string, hasCallback: boolean) =>
          frameRecordedOf(
            box,
            layoutOf(
              { originX: { spring: SLOW_SPRING, hasCallback } },
              { name: box }
            )
          );
        const layouts = {
          nativeLayout: layoutOfBox('native', false),
          frameLayout: layoutOfBox('frame', true),
        };
        resetFrameRecords();
        const clipped = await move(
          { left: START_LEFT, ...layouts },
          { left: PAIR_LEFT, ...layouts }
        );
        await waitUntil(clipped, SLOW_SPRING_MS / 4);
        const startEvents = await takeTraceOf(clipped.nativeTag);
        const playing = await sample(clipped.nativeTag, 'PositionX');
        expect(
          routeOf(startEvents, clipped.nativeTag, 'PositionX', [playing]).kind
        ).toBe('native playing');
        scrollClippingViewTo(CLIPPED_OFFSET);
        await waitUntil(clipped, SLOW_SPRING_MS / 2);
        const transfer = await takeTransferTrace(clipped.nativeTag);
        expect(transfer.host).toBe(
          'TrackEnded:PositionX:false > Ended:Interrupted:PlatformRemoved'
        );
        expect(transfer.hasFrameUpdate).toBe(true);
        const handed = await readPair(clipped);
        const [nativeRecord, twinRecord] = ['native', 'frame'].map((box) =>
          readFrameRecords()
            .filter((record) => record.box === box && record.key === 'originX')
            .pop()
        );
        const twinAt = new Map(
          (twinRecord?.frames ?? []).map(({ timeMs, value }) => [
            timeMs,
            Number(value),
          ])
        );
        const originMs = nativeRecord?.start?.timeMs ?? NaN;
        const nativeFrames = nativeRecord?.frames ?? [];
        const firstHandedIndex = nativeFrames.findIndex(
          ({ timeMs }) => timeMs > originMs && twinAt.has(timeMs)
        );
        const firstHanded = nativeFrames[firstHandedIndex] as
          | (typeof nativeFrames)[number]
          | undefined;
        console.log(
          `SPRING-HAND-OVER | build origin ${originMs}; first native frame after the origin at a time of the twin: native box ${firstHanded?.value} at ${firstHanded && (firstHanded.timeMs - originMs).toFixed(2)} ms after the origin, twin ${firstHanded && twinAt.get(firstHanded.timeMs)}, native frames before it ${firstHandedIndex}; first read after the hand-over: native box ${handed.native.x}, frame driver ${handed.frame.x}, playback keys ${handed.native.keys}`
        );
        expect(firstHanded !== undefined).toBe(true);
        expect(
          firstHanded !== undefined &&
            isNear(
              Number(firstHanded.value),
              twinAt.get(firstHanded.timeMs)!,
              POSITION_TOLERANCE
            )
        ).toBe(true);
        expect(handed.native.keys).toBe(0);
        expect(
          isNear(handed.native.x, handed.frame.x, POSITION_TOLERANCE)
        ).toBe(true);
        scrollClippingViewTo(0);
        expect(
          await waitForCallbacks(['frame:true', 'native:true'], SLOW_SPRING_MS)
        ).toBe('');
        await wait(4 * FRAME_MS);
        expect(sortedCallbacks()).toBe('frame:true,native:true');
        const end = await readBox(clipped.nativeTag);
        expect(end.keys).toBe(0);
        expect(
          isNear(end.shownX, PAIR_LEFT + BOX_SIZE / 2, LAID_OUT_TOLERANCE)
        ).toBe(true);
        await render(null);
      }
    );
  }
});

const styles = StyleSheet.create({
  container: {
    width: 300,
    height: 120,
  },
  box: {
    width: BOX_SIZE,
    height: BOX_SIZE,
    backgroundColor: 'teal',
  },
  scroll: {
    height: 2 * PAIR_CELL_HEIGHT,
  },
  scrollFiller: {
    height: 3000,
  },
});
