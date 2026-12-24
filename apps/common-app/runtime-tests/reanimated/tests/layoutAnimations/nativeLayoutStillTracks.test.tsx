import React from 'react';
import { Platform } from 'react-native';
import { Easing, LinearTransition } from 'react-native-reanimated';

import {
  describe,
  expect,
  render,
  test,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import type { SizeBoxProps, TraceEvent } from './nativeLayoutTestKit';
import {
  BOX_SIZE,
  callbacks,
  FRAME_MS,
  hasNativeLayoutRoute,
  isNear,
  layoutOf,
  layoutRefusalOf,
  mountScene,
  movingGeometryTest,
  ONE_PIXEL,
  onPixelGrid,
  PLAYS_CORE_ANIMATION_MEMBERS,
  resetCallbacks,
  sample,
  SizeScene,
  takeTraceOf,
  waitForCallbacks,
} from './nativeLayoutTestKit';

const HOLD_MS = 1000;
const REPLACING_MS = 100;
const MOVED_LEFT = onPixelGrid(60);
const iosTest = Platform.OS === 'ios' ? test : test.skip;

const HELD_TARGETS = ['Height', 'PositionY', 'Width'];
const HOLDS = layoutOf({
  originY: { duration: HOLD_MS },
  width: { duration: HOLD_MS },
  height: { duration: HOLD_MS },
});

type Replacement = {
  target: string;
  end: SizeBoxProps;
  layout: SizeBoxProps['layout'];
};
const REPLACEMENTS: Replacement[] = [
  {
    target: 'PositionY',
    end: { top: ONE_PIXEL },
    layout: layoutOf(
      { originY: { duration: REPLACING_MS } },
      { name: 'replacing' }
    ),
  },
  {
    target: 'Width',
    end: { width: BOX_SIZE + ONE_PIXEL },
    layout: layoutOf(
      { width: { duration: REPLACING_MS } },
      { name: 'replacing' }
    ),
  },
];

const eventsNamed = (events: TraceEvent[], name: string, generation?: number) =>
  events.filter(
    (event) =>
      event.event === name &&
      (generation === undefined || event.generation === generation)
  );

async function playHolds(
  layout: SizeBoxProps['layout'],
  end: SizeBoxProps = {}
) {
  const tag = await mountScene(<SizeScene layout={layout} />);
  resetCallbacks();
  await render(<SizeScene layout={layout} left={MOVED_LEFT} {...end} />);
  return tag;
}

describe('native layout still tracks', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  for (const { target, end, layout } of REPLACEMENTS) {
    movingGeometryTest(
      `a start that replaces only the ${target} of a set of holds calls back once, after the other holds end at their own time`,
      async () => {
        const tag = await playHolds(HOLDS);
        await wait(REPLACING_MS);
        await render(<SizeScene layout={layout} left={MOVED_LEFT} {...end} />);
        expect(await waitForCallbacks(['replacing:true'], HOLD_MS + 1000)).toBe(
          ''
        );
        await wait(10 * FRAME_MS);
        expect(callbacks.join()).toBe('replacing:true');
        const events = await takeTraceOf(tag);
        const [first, second] = eventsNamed(events, 'Received');
        expect(eventsNamed(events, 'Admitted').length).toBe(2);
        const firstEnds = eventsNamed(events, 'TrackEnded', first.generation);
        expect(
          firstEnds
            .map((event) => `${event.target}:${event.finished}`)
            .sort()
            .join()
        ).toBe(HELD_TARGETS.map((held) => `${held}:${held !== target}`).join());
        for (const { monotonicTimeMs, finished } of firstEnds) {
          if (finished) {
            expect(
              monotonicTimeMs - first.monotonicTimeMs > HOLD_MS - REPLACING_MS
            ).toBe(true);
          }
        }
        expect(
          eventsNamed(events, 'TrackEnded', second.generation).length
        ).toBe(1);
        expect((await sample(tag, 'Width')).playbacks.length).toBe(0);
        await render(null);
      }
    );
  }

  movingGeometryTest(
    'a move of an Image plays its constant width and height on native tracks',
    async () => {
      const image: SizeBoxProps = {
        host: 'Image',
        layout: LinearTransition.duration(HOLD_MS).easing(Easing.linear),
      };
      const tag = await mountScene(<SizeScene {...image} />);
      await render(<SizeScene {...image} left={MOVED_LEFT} />);
      await wait(1.5 * HOLD_MS);
      const events = await takeTraceOf(tag);
      const targets = ['Height', 'PositionX', 'PositionY', 'Width'];
      expect(
        eventsNamed(events, 'TrackStarted')
          .map(({ target }) => target)
          .sort()
          .join()
      ).toBe(targets.join());
      expect(
        eventsNamed(events, 'TrackEnded')
          .map(({ target, finished }) => `${target}:${finished}`)
          .sort()
          .join()
      ).toBe(targets.map((target) => `${target}:true`).join());
      await render(null);
    }
  );

  test('a size change of 0.005 and a size sequence that returns to its start keep all their keys', async () => {
    const layout = layoutOf({
      width: { duration: HOLD_MS, initial: 0.005 },
      height: {
        duration: HOLD_MS / 2,
        via: [{ to: ONE_PIXEL / 2, duration: HOLD_MS / 2 }],
      },
    });
    const tag = await playHolds(layout);
    await wait(HOLD_MS / 4);
    const [width, height] = await Promise.all([
      sample(tag, 'Width'),
      sample(tag, 'Height'),
    ]);
    for (const { members } of [width, height]) {
      expect(members.length).toBe(PLAYS_CORE_ANIMATION_MEMBERS ? 2 : 1);
    }
    const widthValues = width.members[0].values;
    expect(
      widthValues[0][0] - widthValues[widthValues.length - 1][0]
    ).toBeWithinRange(0.004, 0.006);
    expect(height.members[0].values.length).toBe(3);
    await wait(HOLD_MS);
    await render(null);
  });

  test('a held y and a held size play as one member that keeps its value', async () => {
    const tag = await playHolds(HOLDS);
    await wait(HOLD_MS / 4);
    const [y, width] = await Promise.all([
      sample(tag, 'PositionY'),
      sample(tag, 'Width'),
    ]);
    for (const { members, model, presentation } of [y, width]) {
      expect(members.length).toBe(1);
      const [start, end] = members[0].values;
      expect(end[0]).toBe(start[0]);
      if (Platform.OS === 'ios') {
        expect(presentation[0]).toBe(model[0]);
      }
    }
    await wait(HOLD_MS);
    await render(null);
  });

  iosTest(
    'a held y off the model keeps its offset, and a held size off the model keeps the full form',
    async () => {
      const offModel = { duration: HOLD_MS, initial: 0.005, to: 0.005 };
      const tag = await playHolds(
        layoutOf({ originY: offModel, width: offModel })
      );
      await wait(HOLD_MS / 4);
      const [y, width] = await Promise.all([
        sample(tag, 'PositionY'),
        sample(tag, 'Width'),
      ]);
      expect(y.members.length).toBe(1);
      expect(y.presentation[0] - y.model[0]).toBeWithinRange(0.004, 0.006);
      expect(width.members.length).toBe(2);
      expect(width.presentation[0] - width.model[0]).toBeWithinRange(
        0.004,
        0.006
      );
      await wait(HOLD_MS);
      await render(null);
    }
  );

  iosTest('a fixed y keeps the centre offset of a moving height', async () => {
    const layout = layoutOf({
      originY: { duration: 2 * HOLD_MS },
      height: { duration: 2 * HOLD_MS },
    });
    const tag = await playHolds(layout, { left: 0, height: 2 * BOX_SIZE });
    await wait(HOLD_MS);
    const [y, height] = await Promise.all([
      sample(tag, 'PositionY'),
      sample(tag, 'Height'),
    ]);
    expect(height.presentation[0]).toBeWithinRange(
      1.2 * BOX_SIZE,
      1.8 * BOX_SIZE
    );
    expect(y.presentation[0] - y.model[0]).toBeWithinRange(
      (height.presentation[0] - height.model[0]) / 2 - 0.3,
      (height.presentation[0] - height.model[0]) / 2 + 0.3
    );
    await wait(HOLD_MS);
    await render(null);
  });
});

const GROWTH = 2 * BOX_SIZE;
const GROWTH_MS = 2 * HOLD_MS;
const GROWN_WIDTH = BOX_SIZE + GROWTH;
const GROWS = layoutOf({ width: { duration: GROWTH_MS } });

/** Commits `change` at half of a native width track. */
async function interruptGrowth(change: SizeBoxProps) {
  const growing: SizeBoxProps = { left: 0, width: GROWN_WIDTH };
  const tag = await playHolds(GROWS, growing);
  await wait(GROWTH_MS / 2);
  const before = await sample(tag, 'Width');
  expect(before.playbacks.length).toBe(1);
  await render(<SizeScene layout={GROWS} {...growing} {...change} />);
  await wait(4 * FRAME_MS);
  const after = await sample(tag, 'Width');
  const elapsedMs = after.monotonicTimeMs - before.monotonicTimeMs;
  const expectedWidth =
    before.presentation[0] + (GROWTH * elapsedMs) / GROWTH_MS;
  expect(after.presentation[0]).toBeWithinRange(
    expectedWidth - GROWTH / 10,
    expectedWidth + GROWTH / 10
  );
  await wait(1.25 * GROWTH_MS);
  const end = await sample(tag, 'Width');
  expect(end.playbacks.length).toBe(0);
  return { after, end, events: await takeTraceOf(tag) };
}

describe('native layout size tracks that a commit interrupts', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  iosTest(
    'a move hands a live width track to the frame driver when a border appears',
    async () => {
      const { after, end, events } = await interruptGrowth({
        layout: layoutOf({ originX: { duration: GROWTH_MS } }),
        left: MOVED_LEFT,
        style: { borderWidth: 1 },
      });
      expect(after.playbacks.length).toBe(0);
      expect(eventsNamed(events, 'Admitted').length).toBe(1);
      expect(layoutRefusalOf(events).buildFailure).toBe(
        'UnsupportedContinuation'
      );
      expect(isNear(end.presentation[0], GROWN_WIDTH)).toBe(true);
      await render(null);
    }
  );

  iosTest(
    'a second size change plays a new native track from the width on screen',
    async () => {
      const width = GROWN_WIDTH + GROWTH / 2;
      const { after, end, events } = await interruptGrowth({ width });
      expect(after.playbacks.length).toBe(1);
      expect(eventsNamed(events, 'Admitted').length).toBe(2);
      expect(
        eventsNamed(events, 'TrackEnded')
          .map(({ target, finished }) => `${target}:${finished}`)
          .join()
      ).toBe('Width:false,Width:true');
      expect(isNear(end.presentation[0], width)).toBe(true);
      await render(null);
    }
  );

  iosTest(
    'a border that the native track cannot show gives the width on screen to the frame driver',
    async () => {
      const { after, end, events } = await interruptGrowth({
        style: { borderWidth: 1 },
      });
      expect(after.playbacks.length).toBe(0);
      expect(eventsNamed(events, 'Admitted').length).toBe(1);
      expect(layoutRefusalOf(events).buildFailureCause).toBe(
        'SizeDependentPicture'
      );
      expect(isNear(end.presentation[0], GROWN_WIDTH)).toBe(true);
      await render(null);
    }
  );
});
