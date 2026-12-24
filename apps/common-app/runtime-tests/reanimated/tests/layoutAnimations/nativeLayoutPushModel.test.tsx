import React, { useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  SlideInLeft,
} from 'react-native-reanimated';

import {
  expect,
  getTestComponent,
  isViewMountedNatively,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';
import { mountsEachReactCommit } from '../../../ReJest/utils/mountingModel';
import { recordDrawnValues } from '../viewSampler';
import type { Move } from './nativeLayoutPushModelKit';
import {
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
import type { BoxProps } from './nativeLayoutTestKit';
import {
  BOX_REF,
  callbackOf,
  callbacks,
  DURATION,
  END_LEFT,
  FIRST_FRAME_TRAVEL,
  FRAME_MS,
  layoutBuilderCalls,
  layoutOf,
  mountScene,
  movingGeometryTest,
  START_LEFT,
  styles,
  takeTrace,
} from './nativeLayoutTestKit';

const SETTLE_MS = 300;
const MOVE_COUNT = 30;
const DOUBLE_RENDER_COUNT = 10;
const EARLY_OPACITY = 0.2;
const TRAVEL_OF_3_FRAMES = ((END_LEFT - START_LEFT) / DURATION) * 3 * FRAME_MS;
const CONTAINER_REF = 'NativeLayoutPushModelContainer';

describePushModel('native layout push model', () => {
  movingGeometryTest(
    `${MOVE_COUNT} moves of a fixed size draw no final state with no start offset`,
    async () => {
      const layout = linearOf('move');
      const tag = await mountScene(
        <MarkedScene left={START_LEFT} layout={layout} />
      );
      const moves: Move[] = [];
      for (let index = 0; index < MOVE_COUNT; index++) {
        const [from, to] =
          index % 2 === 0 ? [START_LEFT, END_LEFT] : [END_LEFT, START_LEFT];
        moves.push(
          await recordMove(tag, from, to, async () => {
            await render(<MarkedScene left={to} layout={layout} />);
            await wait(DURATION + SETTLE_MS);
          })
        );
      }
      report('fixed moves', moves);
      expect(faultsOf(moves)).toBe('');
      expect(moves.map(({ starts }) => starts)).toBe(moves.map(() => 1));
      expect(moves.map((move) => move.callbacks)).toBe(
        moves.map(() => ['move:true'])
      );
    }
  );

  movingGeometryTest(
    'a refused size change plays on the frame driver',
    async () => {
      const layout = linearOf('size');
      const tag = await mountScene(
        <MarkedScene left={START_LEFT} layout={layout} />
      );
      const move = await recordMove(tag, START_LEFT, END_LEFT, async () => {
        await render(
          <MarkedScene left={END_LEFT} width={150} layout={layout} />
        );
        await wait(DURATION + SETTLE_MS);
      });
      report('refusal', [move]);
      expect(move.starts).toBe(0);
      expect(move.callbacks).toBe(['size:true']);
      expect(move.leftInBatch <= FIRST_FRAME_TRAVEL).toBe(true);
      expect(move.lastLeft).toBe(END_LEFT);
    }
  );

  movingGeometryTest(
    'a start that the host refuses after its build plays that build on the frame driver',
    async () => {
      const layout = layoutOf(
        { originX: { hasCallback: true } },
        { name: 'built' }
      );
      const tag = await mountScene(
        <MarkedScene left={START_LEFT} layout={layout} />
      );
      layoutBuilderCalls.length = 0;
      const move = await recordMove(tag, START_LEFT, END_LEFT, async () => {
        await render(<MarkedScene left={END_LEFT} layout={layout} />);
        await wait(DURATION + SETTLE_MS);
      });
      report('refusal after the build', [move]);
      expect(move.route.includes('LayoutBuildFailed')).toBe(true);
      expect(layoutBuilderCalls).toBe(['built']);
      expect(move.callbacks).toBe(['built:true']);
      expect(move.leftInBatch <= FIRST_FRAME_TRAVEL).toBe(true);
      expect(move.lastLeft).toBe(END_LEFT);
    }
  );

  for (const [name, entering, testOf] of [
    ['FadeIn', FadeIn, test],
    ['SlideInLeft', SlideInLeft, movingGeometryTest],
  ] as const) {
    testOf(
      `${name} of an inserted view starts one time and never shows the end first`,
      async () => {
        await render(<EnteringScene />);
        await wait(SETTLE_MS);
        await takeTrace();
        callbacks.length = 0;
        const samples = await recordDrawnValues(
          getTestComponent(CONTAINER_REF).getTag(),
          ['lastChild'],
          async () => {
            await render(
              <EnteringScene
                entering={entering
                  .duration(DURATION)
                  .withCallback(callbackOf(name))}
              />
            );
            await wait(DURATION + SETTLE_MS);
          }
        );
        const tag = getTestComponent(BOX_REF).getTag();
        const visible = samples
          .map(({ values: [opacity, left] }) => ({ opacity, left }))
          .filter(({ opacity }) => opacity > 0);
        const events = eventsOf(await takeTrace(), tag);
        console.log(
          `PUSH-MODEL | ${JSON.stringify({ caseName: name, callbacks, firstDraws: visible.slice(0, 4), draws: visible.length, ...routeSummaryOf(events) })}`
        );
        expect(callbacks).toBe([`${name}:true`]);
        expect(
          visible.length > 0 &&
            (visible[0].opacity < EARLY_OPACITY ||
              visible[0].left < -FIRST_FRAME_TRAVEL)
        ).toBe(true);
        expect(countOf(events, 'LayoutStartPending')).toBe(1);
        expect(
          Number(await getTestComponent(BOX_REF).getAnimatedStyle('opacity'))
        ).toBe(1);
      }
    );
  }

  test('FadeOut starts one time and leaves no view', async () => {
    const exiting = FadeOut.duration(DURATION).withCallback(callbackOf('exit'));
    const tag = await mountScene(
      <MarkedScene left={START_LEFT} exiting={exiting} />
    );
    let isMountedInPlay = false;
    const samples = await recordDrawnValues(
      tag,
      ['isAttached', 'opacity'],
      async () => {
        await render(<MarkedScene left={END_LEFT} isMounted={false} />);
        await wait(DURATION / 2);
        isMountedInPlay = await isViewMountedNatively(tag);
        await wait(DURATION / 2 + SETTLE_MS);
      }
    );
    const opacities = samples
      .filter(({ values: [isAttached] }) => isAttached === 1)
      .map(({ values }) => values[1]);
    const events = eventsOf(await takeTrace(), tag);
    const isLeft = await isViewMountedNatively(tag);
    console.log(
      `PUSH-MODEL | ${JSON.stringify({ caseName: 'FadeOut', callbacks, lastOpacities: opacities.slice(-4), draws: opacities.length, isMountedInPlay, isLeft, ...routeSummaryOf(events) })}`
    );
    expect(isMountedInPlay).toBe(true);
    expect(isLeft).toBe(false);
    expect(callbacks).toBe(['exit:true']);
    expect(
      opacities.every(
        (opacity, index) => index === 0 || opacity <= opacities[index - 1]
      )
    ).toBe(true);
    expect(countOf(events, 'LayoutStartPending')).toBe(1);
  });

  for (const gapMs of [0, 100]) {
    movingGeometryTest(
      `two fast moves with ${gapMs} ms between them have no jump`,
      async () => {
        const layout = linearOf('fast');
        const tag = await mountScene(
          <MarkedScene left={START_LEFT} layout={layout} />
        );
        const move = await recordMove(tag, START_LEFT, 200, async () => {
          await render(<MarkedScene left={END_LEFT} layout={layout} />);
          await wait(gapMs);
          await render(<MarkedScene left={200} layout={layout} />);
          await wait(DURATION + SETTLE_MS);
        });
        report(`two moves, ${gapMs} ms`, [move]);
        expect(move.lastLeft).toBe(200);
        expect(move.drawsAtEndBeforeHalf).toBe(0);
        expect(move.callbacks.length).toBe(
          move.starts + move.buildsWithNoNativeStart
        );
        expect(move.callbacks[move.callbacks.length - 1]).toBe('fast:true');
      }
    );

    movingGeometryTest(
      `a return to the first place after ${gapMs} ms has no jump`,
      async () => {
        const layout = linearOf('return');
        const tag = await mountScene(
          <MarkedScene left={START_LEFT} layout={layout} />
        );
        const move = await recordMove(tag, START_LEFT, START_LEFT, async () => {
          await render(<MarkedScene left={END_LEFT} layout={layout} />);
          await wait(gapMs);
          await render(<MarkedScene left={START_LEFT} layout={layout} />);
          await wait(DURATION + SETTLE_MS);
        });
        report(`return, ${gapMs} ms`, [move]);
        expect(move.lastLeft).toBe(START_LEFT);
        expect(move.largestStep <= TRAVEL_OF_3_FRAMES).toBe(true);
        expect(move.callbacks).toBe(['return:false', 'return:true']);
      }
    );

    test(`a removal ${gapMs} ms after the start of a move leaves no view`, async () => {
      const layout = linearOf('removed');
      const tag = await mountScene(
        <MarkedScene left={START_LEFT} layout={layout} />
      );
      const samples = await recordDrawnValues(
        tag,
        ['isAttached', ...PROPERTIES],
        async () => {
          await render(<MarkedScene left={END_LEFT} layout={layout} />);
          await wait(gapMs);
          await render(<MarkedScene left={END_LEFT} isMounted={false} />);
          await wait(DURATION + SETTLE_MS);
        }
      );
      const places = samples
        .filter(({ values: [isAttached] }) => isAttached === 1)
        .map(({ values }) => leftOf(values.slice(1)));
      const events = eventsOf(await takeTrace(), tag);
      const isLeft = await isViewMountedNatively(tag);
      console.log(
        `PUSH-MODEL | ${JSON.stringify({ caseName: `removal, ${gapMs} ms`, callbacks, lastPlaces: places.slice(-4), draws: places.length, isLeft, ...routeSummaryOf(events) })}`
      );
      expect(isLeft).toBe(false);
      expect(callbacks.length <= 1).toBe(true);
      expect(callbacks.includes('removed:true')).toBe(false);
      expect(places.every((place) => place < END_LEFT / 2)).toBe(true);
      expect(countOf(events, 'Ended')).toBe(countOf(events, 'Received'));
    });
  }

  secondSurfaceTest('commits of another surface change no start', async () => {
    const surface = await startSurface(TickingSurface);
    const moves: Move[] = [];
    try {
      await wait(SETTLE_MS);
      const layout = linearOf('beside');
      const tag = await mountScene(
        <MarkedScene left={START_LEFT} layout={layout} />
      );
      for (const [from, to] of [
        [START_LEFT, END_LEFT],
        [END_LEFT, START_LEFT],
      ]) {
        moves.push(
          await recordMove(tag, from, to, async () => {
            await render(<MarkedScene left={to} layout={layout} />);
            await wait(DURATION + SETTLE_MS);
          })
        );
      }
    } finally {
      await surface.stop();
    }
    report('other surface', moves);
    expect(faultsOf(moves)).toBe('');
    expect(moves.map((move) => move.callbacks)).toBe(
      moves.map(() => ['beside:true'])
    );
  });

  movingGeometryTest(
    `a move on mount plays only when Android mounts both positions in each of ${DOUBLE_RENDER_COUNT} rounds`,
    async () => {
      const mountsBothPositions = mountsEachReactCommit();
      const rounds = [];
      for (let round = 0; round < DOUBLE_RENDER_COUNT; round++) {
        await render(null);
        await wait(100);
        await takeTrace();
        callbacks.length = 0;
        await render(<MovesOnMount key={round} layout={linearOf('double')} />);
        const box = getTestComponent(BOX_REF);
        await wait(DURATION + SETTLE_MS);
        const events = eventsOf(await takeTrace(), box.getTag());
        const finalPosition = await box.getMountedViewProps();
        rounds.push({
          x: finalPosition?.x,
          callbacks: [...callbacks],
          ...routeSummaryOf(events),
        });
      }
      console.log(
        `PUSH-MODEL | ${JSON.stringify({ caseName: 'double render', rounds })}`
      );
      for (const round of rounds) {
        expect(round.x).toBe(END_LEFT, ComparisonMode.PIXEL);
        expect(round.starts).toBe(mountsBothPositions ? 1 : 0);
        expect(round.buildsWithNoNativeStart).toBe(0);
        expect(round.callbacks).toBe(
          mountsBothPositions ? ['double:true'] : []
        );
      }
    }
  );
});

type EnteringProps = {
  entering?: Parameters<typeof Animated.View>[0]['entering'];
};

function EnteringScene({ entering }: EnteringProps) {
  const ref = useTestRef(CONTAINER_REF);
  return (
    <Animated.View ref={ref} collapsable={false} style={styles.container}>
      {entering && <EnteringBox entering={entering} />}
    </Animated.View>
  );
}

function EnteringBox({ entering }: EnteringProps) {
  const ref = useTestRef(BOX_REF);
  return <Animated.View ref={ref} entering={entering} style={styles.box} />;
}

function MovesOnMount({ layout }: Pick<BoxProps, 'layout'>) {
  const [left, setLeft] = useState(START_LEFT);
  useLayoutEffect(() => setLeft(END_LEFT), []);
  return <MarkedScene left={left} layout={layout} />;
}

function TickingSurface() {
  const [tick, setTick] = useState(0);
  React.useEffect(() => {
    const interval = setInterval(() => setTick((value) => value + 1), 16);
    return () => clearInterval(interval);
  }, []);
  return (
    <View collapsable={false} style={{ width: 20 + (tick % 10), height: 10 }} />
  );
}
