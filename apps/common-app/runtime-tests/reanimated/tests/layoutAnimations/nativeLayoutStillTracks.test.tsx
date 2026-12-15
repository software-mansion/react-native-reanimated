import React from 'react';
import { Platform } from 'react-native';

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
  layoutOf,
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
