import React from 'react';
import { Platform, View } from 'react-native';
import { FadeIn, ReduceMotion } from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import type { TraceEvent } from '../nativeAnimationObservation';
import { animatorDurationScale } from '../viewSampler';
import type { SizeBoxProps } from './nativeLayoutTestKit';
import {
  BOX_REF,
  callbackOf,
  centerOf,
  END_LEFT,
  hasNativeLayoutRoute,
  isHostEvent,
  layoutOf,
  movingGeometryTest,
  OPACITY_TOLERANCE,
  POSITION_TOLERANCE,
  renderBox,
  resetCallbacks,
  sample,
  Scene,
  SizeBox,
  START_LEFT,
  styles,
  takeTrace,
  takeTraceOf,
  waitForCallbacks,
} from './nativeLayoutTestKit';

const DURATION = 1000;
const READ_MS = 150;
const REFUSED_BUILD = 'LayoutBuildFailed:UnsupportedTarget:AnimatorsDisabled';

describe('native layout with the system animator duration scale', () => {
  if (Platform.OS !== 'android' || !hasNativeLayoutRoute) {
    return;
  }

  movingGeometryTest(
    'an X layout animation moves and gives layout:true',
    async () => {
      const layout = layoutOf(
        { originX: { duration: DURATION, reduceMotion: ReduceMotion.Never } },
        { name: 'layout' }
      );
      const tag = await renderBox({ layout });
      resetCallbacks();
      await render(<Scene left={END_LEFT} layout={layout} />);
      await wait(READ_MS);
      const read = await sample(tag, 'PositionX');
      const events = (await takeTraceOf(tag)).filter(isHostEvent);
      await expectRoute(events, read.playbacks.length);
      expect(read.presentation[0]).toBeWithinRange(
        centerOf(START_LEFT) + POSITION_TOLERANCE,
        centerOf(END_LEFT) - POSITION_TOLERANCE
      );
      expect(await waitForCallbacks(['layout:true'])).toBe('');
      await render(null);
    }
  );

  test('FadeIn fades in and gives entering:true', async () => {
    const entering = FadeIn.duration(DURATION)
      .reduceMotion(ReduceMotion.Never)
      .withCallback(callbackOf('entering'));
    await render(<EnteringScene isMounted={false} entering={entering} />);
    await takeTrace();
    resetCallbacks();
    await render(<EnteringScene isMounted entering={entering} />);
    const tag = getTestComponent(BOX_REF).getTag();
    await wait(READ_MS);
    const read = await sample(tag, 'Opacity');
    const events = (await takeTraceOf(tag)).filter(isHostEvent);
    await expectRoute(events, read.playbacks.length);
    expect(read.presentation[0]).toBeWithinRange(OPACITY_TOLERANCE, 0.5);
    expect(await waitForCallbacks(['entering:true'])).toBe('');
    await render(null);
  });
});

async function expectRoute(events: TraceEvent[], playbacks: number) {
  if ((await animatorDurationScale()) === 0) {
    expect(buildRefusalsOf(events)).toBe(REFUSED_BUILD);
    expect(playbacks).toBe(0);
  } else {
    expect(startsOf(events)).toBe(1);
    expect(playbacks).toBe(1);
  }
}

function buildRefusalsOf(events: TraceEvent[]) {
  return events
    .map(({ event, buildFailure, buildFailureCause }) =>
      [event, buildFailure, buildFailureCause].join(':')
    )
    .join(' > ');
}

function startsOf(events: TraceEvent[]) {
  return events.filter(({ event }) => event === 'Admitted').length;
}

function EnteringScene({
  isMounted,
  ...box
}: Pick<SizeBoxProps, 'entering'> & { isMounted: boolean }) {
  return (
    <View style={styles.container}>{isMounted && <SizeBox {...box} />}</View>
  );
}
