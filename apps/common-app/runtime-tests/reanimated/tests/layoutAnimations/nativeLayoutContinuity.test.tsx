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
import { scheduleOnRN } from 'react-native-worklets';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import type { SharedPair, TraceEvent } from './nativeLayoutTestKit';
import {
  SharedScreens,
  BOX_SIZE,
  callbacks,
  centerOf,
  DURATION,
  END_LEFT,
  FRAME_MS,
  PAIR_DURATION,
  PAIR_LEFT,
  hasNativeLayoutRoute,
  LAID_OUT_TOLERANCE,
  LAYOUT_DURATION,
  layoutOf,
  LONG_MOVE,
  renderBox,
  sample,
  Scene,
  START_LEFT,
  takeTrace,
  takeTraceOf,
  movingGeometryTest,
} from './nativeLayoutTestKit';

const SHARED_SOURCE_REF = 'NativeLayoutContinuitySharedSource';
const SHARED_PARENT_REF = 'NativeLayoutContinuitySharedParent';
type SharedStart = { x: number; opacity: number };
const sharedStarts: SharedStart[] = [];
const recordSharedStart = (start: SharedStart) => sharedStarts.push(start);
const SHARED: SharedPair = {
  sharedTag: 'native-layout-continuity',
  transition: SharedTransition.custom((values) => {
    'worklet';
    scheduleOnRN(recordSharedStart, {
      x:
        values.currentOriginX +
        values.currentWidth / 2 +
        values.currentTransform.matrix[12],
      opacity: values.currentOpacity,
    });
    const timing = { duration: PAIR_DURATION / 3 };
    return {
      originX: withTiming(values.targetOriginX, timing),
      originY: withTiming(values.targetOriginY, timing),
    };
  }),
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

  /** The source view itself moves to the target. */
  async function playIntoSharedTransition(
    layout: LayoutAnimationFunction,
    end: Pick<SharedScreensProps, 'left' | 'opacity'>,
    parent: Pick<SharedScreensProps, 'movesParent' | 'transform'> = {}
  ) {
    const screens = (
      place: Pick<SharedScreensProps, 'left' | 'opacity'>,
      showTarget: boolean
    ) => (
      <SharedLayoutScreens
        {...place}
        {...parent}
        showTarget={showTarget}
        layout={layout}
      />
    );
    await render(screens({ left: START_LEFT }, false));
    await wait(50);
    const sourceTag = getTestComponent(SHARED_SOURCE_REF).getTag();
    const animatedTag = parent.movesParent
      ? getTestComponent(SHARED_PARENT_REF).getTag()
      : sourceTag;
    callbacks.length = 0;
    sharedStarts.length = 0;
    await render(screens(end, false));
    await wait(PAIR_DURATION / 3);
    const before = await sampleShared(animatedTag);
    await render(screens(end, true));
    await wait(2 * FRAME_MS);
    return { sourceTag, before, after: await sampleShared(sourceTag) };
  }

  async function sampleShared(tag: number) {
    const [position, transform, opacity] = await Promise.all([
      sample(tag, 'PositionX'),
      sample(tag, 'Transform'),
      sample(tag, 'Opacity'),
    ]);
    return {
      shown: {
        x: position.presentation[0] + transform.presentation[12],
        opacity: opacity.presentation[0],
      },
      mounted: {
        x: position.model[0] + transform.model[12],
        opacity: opacity.model[0],
      },
      keys: opacity.playbacks.length,
    };
  }

  /** The native animation goes on from the read to the start. */
  function expectStartBeforeMountedValue(
    key: keyof SharedStart,
    { shown, mounted }: Awaited<ReturnType<typeof sampleShared>>
  ) {
    const [start] = sharedStarts;
    const progress = (start[key] - shown[key]) / (mounted[key] - shown[key]);
    expect(progress).toBeWithinRange(-0.01, 0.99);
  }

  movingGeometryTest(
    'a shared transition from a view with a native X and opacity group starts at the values on screen and ends the layout animation',
    async () => {
      const timing = { duration: PAIR_DURATION };
      const { sourceTag, before, after } = await playIntoSharedTransition(
        layoutOf(
          { originX: timing, opacity: { ...timing, initial: 1, to: 0.5 } },
          { name: 'source' }
        ),
        { left: PAIR_LEFT, opacity: 0.5 }
      );
      expect(before.keys).toBe(2);
      expectStartBeforeMountedValue('x', before);
      expectStartBeforeMountedValue('opacity', before);
      expect(after.keys).toBe(0);
      expect(callbacks.join()).toBe('source:false');

      await wait(PAIR_DURATION);
      const rest = await sampleShared(sourceTag);
      expect(
        Math.abs(rest.shown.x - centerOf(PAIR_LEFT)) <= LAID_OUT_TOLERANCE
      ).toBe(true);
      expect(rest.shown.opacity).toBe(0);
      expect(callbacks.join()).toBe('source:false');
      await render(null);
    }
  );

  movingGeometryTest(
    'a shared transition from a child of a view with a native transform track starts at the place on screen',
    async () => {
      const travel = 90;
      const { before } = await playIntoSharedTransition(
        layoutOf(
          {},
          {
            transform: {
              operations: [['translateX', 0, travel]],
              shared: { duration: PAIR_DURATION },
            },
          }
        ),
        { left: START_LEFT + 2 },
        { movesParent: true, transform: [{ translateX: travel }] }
      );
      expect(before.keys).toBe(1);
      expectStartBeforeMountedValue('x', before);
      await render(null);
    }
  );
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
