import React from 'react';
import type { ViewStyle } from 'react-native';
import { Platform, StyleSheet, View } from 'react-native';
import type {
  EntryAnimationsValues,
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
  callbackOf,
  callbacks,
  callbackTimeOf,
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
  middleOf,
  mountScene,
  narrowClockOffset,
  nativeOriginOf,
  POSITION_TOLERANCE,
  renderBox,
  resetCallbacks,
  sample,
  Scene,
  START_LEFT,
  takeTrace,
  takeTraceOf,
  movingGeometryTest,
  waitForCallbacks,
  NATIVE_ANIMATION_ROUTES,
} from './nativeLayoutTestKit';

const PLAYS_SHARED_ELEMENTS = NATIVE_ANIMATION_ROUTES.pullsInMount;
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

const REPLACED_MOVE_MS = 1000;
const REPLACES_AFTER_MS = 100;
const REPLACING_MOVE_MS = 100;

async function replacedMoveCallbackDelayMs() {
  const tag = await renderBox({ layout: replacedMove });
  const clockOffset = await narrowClockOffset(tag);
  await render(<Scene left={END_LEFT} layout={replacedMove} />);
  await wait(REPLACES_AFTER_MS);
  resetCallbacks();
  await render(<Scene left={END_LEFT / 2} layout={replacingMoveOf()} />);
  expect(
    await waitForCallbacks(['replacing:true'], REPLACED_MOVE_MS + 1000)
  ).toBe('');
  const events = await takeTraceOf(tag);
  const admitted = events.filter(({ event }) => event === 'Admitted');
  expect(admitted.length).toBe(2);
  await render(null);
  return (
    callbackTimeOf('replacing').emittedMs +
    middleOf(clockOffset) -
    middleOf(nativeOriginOf(events, admitted[0], clockOffset))
  );
}

function replacedMove(values: LayoutAnimationsValues) {
  'worklet';
  return {
    initialValues: {
      originX: values.currentOriginX,
      originY: values.currentOriginY,
    },
    animations: {
      originX: withTiming(values.targetOriginX, {
        duration: REPLACED_MOVE_MS,
        easing: Easing.linear,
      }),
      originY: withTiming(values.targetOriginY, {
        duration: REPLACED_MOVE_MS,
      }),
    },
  };
}

function replacingMoveOf() {
  const callback = callbackOf('replacing');
  return (values: LayoutAnimationsValues) => {
    'worklet';
    return {
      initialValues: { originX: values.currentOriginX },
      animations: {
        originX: withTiming(values.targetOriginX, {
          duration: REPLACING_MOVE_MS,
          easing: Easing.linear,
        }),
      },
      callback,
    };
  };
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

function moveWithStillOpacity(values: LayoutAnimationsValues) {
  'worklet';
  return {
    initialValues: { originX: values.currentOriginX, opacity: ENDED_OPACITY },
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

function growWithEndedOpacity() {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ scale: 0.5 }] },
    animations: {
      opacity: withTiming(ENDED_OPACITY, { duration: DURATION / 4 }),
      transform: [
        {
          scale: withTiming(1, {
            duration: LAYOUT_DURATION,
            easing: Easing.linear,
          }),
        },
      ],
    },
  };
}

const WRITTEN_OPACITY = 0.9;

function fadeOutFromWrittenOpacity() {
  'worklet';
  return {
    initialValues: { opacity: WRITTEN_OPACITY },
    animations: {
      opacity: withTiming(0, {
        duration: EXIT_DURATION,
        easing: Easing.linear,
      }),
    },
  };
}

const EXIT_FADE = FadeOut.duration(EXIT_DURATION).easing(Easing.linear);

type ExitBoxProps = {
  left: number;
  layout?: typeof moveOnly;
  entering?: typeof growWithEndedOpacity;
  exiting?: typeof EXIT_FADE | typeof fadeOutFromWrittenOpacity;
  style?: ViewStyle;
  isMounted?: boolean;
};

function ExitBox({
  left,
  layout,
  entering,
  exiting = EXIT_FADE,
  style,
  isMounted = true,
}: ExitBoxProps) {
  const ref = useTestRef(EXIT_BOX_REF);
  return (
    <View style={styles.exitScene}>
      {isMounted && (
        <Animated.View
          ref={ref}
          layout={layout}
          entering={entering}
          exiting={exiting}
          style={[styles.exitBox, { left }, style]}
        />
      )}
    </View>
  );
}

const WRAPPER_LEFT = 60;

function enterFromLeft(values: EntryAnimationsValues) {
  'worklet';
  return {
    initialValues: { originX: values.targetOriginX - END_LEFT },
    animations: {
      originX: withTiming(values.targetOriginX, {
        duration: LAYOUT_DURATION,
        easing: Easing.linear,
      }),
    },
  };
}

type WrappedBoxProps = {
  left: number;
  isWrapperFlat: boolean;
  layout?: typeof moveOnly;
  entering?: typeof enterFromLeft;
};

/** React moves the box to the scene when the wrapper becomes flat. */
function WrappedBox({
  left,
  isWrapperFlat,
  layout,
  entering,
}: WrappedBoxProps) {
  const ref = useTestRef(EXIT_BOX_REF);
  return (
    <View collapsable={false} style={styles.exitScene}>
      <View collapsable={isWrapperFlat} style={styles.wrapper}>
        <Animated.View
          ref={ref}
          layout={layout}
          entering={entering}
          style={[styles.exitBox, { left }]}
        />
      </View>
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

  function expectWrittenOpacity(opacity: number) {
    expect(opacity).toBeWithinRange(
      WRITTEN_OPACITY - 0.01,
      WRITTEN_OPACITY + 0.01
    );
  }

  movingGeometryTest(
    'an exit starts from its initial opacity after a commit replaced the ended opacity of a layout animation that still plays',
    async () => {
      const box = (props: Partial<ExitBoxProps>) => (
        <ExitBox
          left={END_LEFT}
          layout={moveWithEndedOpacity}
          exiting={fadeOutFromWrittenOpacity}
          {...props}
        />
      );
      const style = { opacity: WRITTEN_OPACITY };
      const tag = await mountScene(box({ left: START_LEFT }), EXIT_BOX_REF);
      await render(box({}));
      await wait(DURATION / 2);
      await render(box({ style }));
      await wait(2 * FRAME_MS);
      expectWrittenOpacity((await sample(tag, 'Opacity')).presentation[0]);
      expect((await sample(tag, 'PositionX')).playbacks.length).toBe(1);

      await render(box({ style, isMounted: false }));
      await wait(2 * FRAME_MS);
      expect((await sample(tag, 'Opacity')).presentation[0]).toBeWithinRange(
        WRITTEN_OPACITY - 0.07,
        WRITTEN_OPACITY + 0.02
      );
      await wait(EXIT_DURATION);
      await render(null);
    }
  );

  movingGeometryTest(
    'a hand-over to the frame driver keeps the opacity of a commit that came after the native opacity ended',
    async () => {
      const box = (props: Partial<ExitBoxProps>) => (
        <ExitBox left={START_LEFT} entering={growWithEndedOpacity} {...props} />
      );
      await render(<View />);
      await wait(50);
      await render(box({}));
      const tag = getTestComponent(EXIT_BOX_REF).getTag();
      await wait(DURATION / 2);
      const before = await sample(tag, 'Opacity');
      expect(before.playbacks.map(({ target }) => target).join()).toBe(
        'Transform'
      );
      expect(before.presentation[0]).toBeWithinRange(
        ENDED_OPACITY - 0.01,
        ENDED_OPACITY + 0.01
      );

      // The native route cannot play a scale on a view with a transform origin.
      const style = { opacity: WRITTEN_OPACITY, transformOrigin: 'top left' };
      await render(box({ style }));
      await wait(DURATION / 4);
      expect((await sample(tag, 'Transform')).playbacks.length).toBe(0);
      expectWrittenOpacity((await sample(tag, 'Opacity')).presentation[0]);
      await wait(LAYOUT_DURATION);
      expectWrittenOpacity((await sample(tag, 'Opacity')).presentation[0]);
      await render(null);
    }
  );

  test('an exit starts from the opacity that a layout animation keeps', async () => {
    const tag = await mountScene(
      <ExitBox left={START_LEFT} layout={moveWithStillOpacity} />,
      EXIT_BOX_REF
    );
    await render(<ExitBox left={END_LEFT} layout={moveWithStillOpacity} />);
    await wait(DURATION / 2);
    await render(
      <ExitBox
        left={END_LEFT}
        layout={moveWithStillOpacity}
        isMounted={false}
      />
    );
    await wait(2 * FRAME_MS);
    expect((await sample(tag, 'Opacity')).presentation[0]).toBeWithinRange(
      ENDED_OPACITY - 0.07,
      ENDED_OPACITY + 0.02
    );
    await wait(EXIT_DURATION);
    await render(null);
  });

  async function sampleInScene(tag: number, isWrapperFlat: boolean) {
    const { presentation, playbacks } = await sample(tag, 'PositionX');
    return {
      x: presentation[0] + (isWrapperFlat ? 0 : WRAPPER_LEFT),
      playbackCount: playbacks.length,
    };
  }

  function expectNoJump(fromX: number, toX: number) {
    expect(toX - fromX).toBeWithinRange(-POSITION_TOLERANCE, WRAPPER_LEFT / 2);
  }

  async function expectAtRest(tag: number, left: number) {
    await wait(LAYOUT_DURATION + 10 * FRAME_MS);
    const { x } = await sampleInScene(tag, true);
    expect(
      Math.abs(x - centerOf(WRAPPER_LEFT + left)) <= LAID_OUT_TOLERANCE
    ).toBe(true);
  }

  movingGeometryTest(
    'a layout animation that starts when its view gets a new parent starts at the place on screen',
    async () => {
      const box = (left: number, isWrapperFlat: boolean) => (
        <WrappedBox
          left={left}
          isWrapperFlat={isWrapperFlat}
          layout={moveOnly}
        />
      );
      const tag = await mountScene(box(START_LEFT, false), EXIT_BOX_REF);
      await render(box(END_LEFT, false));
      await wait(LAYOUT_DURATION / 2);
      const before = await sampleInScene(tag, false);
      expect(before.playbackCount).toBe(1);

      await render(box(END_LEFT, true));
      await wait(2 * FRAME_MS);
      expectNoJump(before.x, (await sampleInScene(tag, true)).x);

      await expectAtRest(tag, END_LEFT);
      await render(null);
    }
  );

  movingGeometryTest(
    'an entering animation whose view gets a new parent keeps its place on screen, and a later layout animation starts there',
    async () => {
      const box = (props: Partial<WrappedBoxProps>) => (
        <WrappedBox
          left={END_LEFT}
          isWrapperFlat
          entering={enterFromLeft}
          {...props}
        />
      );
      await render(<View />);
      await wait(50);
      await render(box({ isWrapperFlat: false }));
      const tag = getTestComponent(EXIT_BOX_REF).getTag();
      await wait(LAYOUT_DURATION / 4);
      const before = await sampleInScene(tag, false);
      expect(before.playbackCount).toBe(1);

      await render(box({}));
      await wait(2 * FRAME_MS);
      const moved = await sampleInScene(tag, true);
      expectNoJump(before.x, moved.x);

      await render(box({ layout: moveOnly }));
      await render(box({ layout: moveOnly, left: 2 * END_LEFT }));
      await wait(2 * FRAME_MS);
      expectNoJump(moved.x, (await sampleInScene(tag, true)).x);

      await expectAtRest(tag, 2 * END_LEFT);
      await render(null);
    }
  );

  movingGeometryTest(
    'a start that replaces only the x of a move calls back after the y of the move ends',
    async () => {
      expect(
        (await replacedMoveCallbackDelayMs()) > REPLACED_MOVE_MS - FRAME_MS
      ).toBe(true);
    }
  );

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
      keys: opacity.playbacks.length,
    };
  }

  function expectStartBeforeEnd(
    key: keyof SharedStart,
    { shown }: Awaited<ReturnType<typeof sampleShared>>,
    end: number
  ) {
    const [start] = sharedStarts;
    const progress = (start[key] - shown[key]) / (end - shown[key]);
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
      expect(before.keys).toBe(PLAYS_SHARED_ELEMENTS ? 2 : 0);
      expectStartBeforeEnd('x', before, centerOf(PAIR_LEFT));
      expectStartBeforeEnd('opacity', before, 0.5);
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
      expect(before.keys).toBe(PLAYS_SHARED_ELEMENTS ? 1 : 0);
      expectStartBeforeEnd('x', before, centerOf(START_LEFT + 2) + travel);
      await render(null);
    }
  );
});

const styles = StyleSheet.create({
  exitScene: {
    height: 2 * BOX_SIZE,
  },
  wrapper: {
    marginLeft: WRAPPER_LEFT,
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
