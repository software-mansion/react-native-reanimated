import React, { useLayoutEffect, useState } from 'react';
import { PixelRatio, View } from 'react-native';
import type {
  EntryAnimationsValues,
  LayoutAnimationsValues,
} from 'react-native-reanimated';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  FlipInXUp,
  Keyframe,
  LightSpeedInRight,
  LinearTransition,
  withDelay,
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
  Playback,
  TargetSample,
  TraceEvent,
} from '../nativeAnimationObservation';
import { pendingBuildCountOf } from '../nativeAnimationObservation';
import type { SizeBoxProps } from './nativeLayoutTestKit';
import {
  afterMountOf,
  BOX_REF,
  BOX_SIZE,
  callbackOf,
  callbacks,
  DURATION,
  END_LEFT,
  entryExitOf,
  FRAME_MS,
  hasNativeLayoutRoute,
  hasView,
  isHostEvent,
  isNear,
  layoutOf,
  leaves,
  mountScene,
  NATIVE_ANIMATION_TEST_HOOKS,
  ONE_PIXEL,
  PLAYS_SIZE_CHANGE,
  PLAYS_3D_OPERATIONS,
  playsSizeChangeOf,
  POSITION_TOLERANCE,
  renderBox,
  routeOf,
  sample,
  Scene,
  SizeBox,
  SizeScene,
  START_LEFT,
  styles,
  takeTrace,
  takeTraceOf,
  testHookOf,
  movingGeometryTest,
  waitForCallbacks,
} from './nativeLayoutTestKit';

describe('native layout route: the test hooks', () => {
  for (const name of NATIVE_ANIMATION_TEST_HOOKS) {
    test(`the native animation test hook ${name} exists`, () => {
      expect(typeof testHookOf(name)).toBe('function');
    });
  }
});

describe('native layout route: the start that the route function reads', () => {
  const TAG = 7;
  const eventOf = (
    sequence: number,
    event: string,
    generation: number,
    fields: Partial<TraceEvent> = {}
  ): TraceEvent => ({
    sequence,
    monotonicTimeMs: sequence,
    event,
    surfaceId: 1,
    tag: TAG,
    owner: 'Layout',
    generation,
    ...fields,
  });
  const sampleOf = (
    model: number[],
    monotonicTimeMs: number,
    playbacks: Playback[] = []
  ): TargetSample => ({
    model,
    presentation: model,
    playbacks,
    monotonicTimeMs,
  });
  const playbackOf = (generation: number, target: string): Playback => ({
    surfaceId: 1,
    tag: TAG,
    owner: 'Layout',
    generation,
    target,
  });

  test('a refusal after an immediate start of the target gives FRAME-DRIVEN', () => {
    const events = [
      eventOf(1, 'TrackStarted', 1, { target: 'Opacity' }),
      eventOf(2, 'Admitted', 1),
      eventOf(3, 'TrackEnded', 1, { target: 'Opacity', finished: true }),
      eventOf(10, 'LayoutBuildFailed', 2, {
        buildFailure: 'UnsupportedTarget',
      }),
    ];
    const samples = [sampleOf([0.2], 20), sampleOf([0.4], 30)];
    expect(routeOf(events, TAG, 'Opacity', samples, () => true).kind).toBe(
      'frame-driven'
    );
  });

  test('a live track of the target beside a later start of another target gives NATIVE PLAYING of its own command', () => {
    const events = [
      eventOf(1, 'TrackStarted', 1, { target: 'Width' }),
      eventOf(2, 'Admitted', 1),
      eventOf(5, 'TrackStarted', 2, { target: 'Transform' }),
      eventOf(6, 'Admitted', 2),
    ];
    const playing = sampleOf([60], 20, [
      playbackOf(1, 'Width'),
      playbackOf(2, 'Transform'),
    ]);
    const route = routeOf(events, TAG, 'Width', [playing]);
    if (route.kind !== 'native playing') {
      throw new Error(`The live Width track reports ${route.kind}.`);
    }
    expect(route.command.generation).toBe(1);
  });

  test('a timed track whose end follows its admission gives no route', async () => {
    const events = [
      eventOf(1, 'TrackStarted', 1, { target: 'Opacity', durationMs: 400 }),
      eventOf(2, 'Admitted', 1),
      eventOf(3, 'TrackEnded', 1, { target: 'Opacity', finished: true }),
    ];
    await expect(() =>
      routeOf(events, TAG, 'Opacity', [sampleOf([1], 500)])
    ).toThrow('no immediate end');
  });
});

describe('native layout route', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  movingGeometryTest(
    'a moving native form reports NATIVE PLAYING for each of its targets',
    async () => {
      const tag = await renderBox();
      await render(<Scene left={END_LEFT} />);
      await wait(DURATION / 2);
      const events = await takeTrace();
      for (const target of ['PositionX', 'PositionY']) {
        const route = routeOf(events, tag, target, [await sample(tag, target)]);
        expect(route.kind).toBe('native playing');
      }
      await render(null);
    }
  );

  movingGeometryTest(
    'a form with no duration ends each track immediately and calls back once',
    async () => {
      await render(null);
      await takeTrace();
      callbacks.length = 0;
      await render(<SizeScene entering={immediateEntering} />);
      expect(await waitForCallbacks(['immediate:true'])).toBe('');
      await wait(10 * FRAME_MS);
      const tag = getTestComponent(BOX_REF).getTag();
      const events = await takeTraceWithIgnoredEndsOf(tag);
      for (const target of ['Opacity', 'PositionX']) {
        const route = routeOf(events, tag, target, [await sample(tag, target)]);
        expect(route.kind).toBe('native immediate');
      }
      expectCompletedTracks(events, 1);
      await expectAtModelWithNoPlayback(tag);
      expect(callbacks).toBe(['immediate:true']);
      await render(null);
    }
  );

  movingGeometryTest(
    'a throwing entry callback reports its error and lets both builds finish',
    async () => {
      await render(null);
      await takeTrace();
      callbacks.length = 0;
      const before = pendingBuildCountOf();
      await expect(async () => {
        await render(
          <View>
            <SizeBox refName={FIRST_REF} entering={throwingEntering} />
            <SizeBox refName={SECOND_REF} entering={immediateEntering} />
          </View>
        );
      }).toThrow(ENTRY_CALLBACK_ERROR);
      const expected = ['immediate:true', 'throwing:true'];
      expect(await waitForCallbacks(expected)).toBe('');
      const events = (await takeTrace()).filter(isHostEvent);
      for (const ref of [FIRST_REF, SECOND_REF]) {
        const tag = getTestComponent(ref).getTag();
        expectStartRoute(
          events.filter((event) => event.tag === tag),
          undefined
        );
      }
      expect([...callbacks].sort()).toBe(expected);
      expect(pendingBuildCountOf()).toBe(before);
      await render(null);
    }
  );

  movingGeometryTest(
    'an opacity with no duration that replaces a playing fade shows the opacity model, and its timed sibling plays',
    async () => {
      const tag = await mountScene(<SizeScene layout={DELAYED_FADE} />);
      await render(<SizeScene layout={DELAYED_FADE} left={END_LEFT} />);
      await wait(FADE_MS / 4);
      const fading = await sample(tag, 'Opacity');
      expect(fading.presentation[0] < 0.9).toBe(true);
      expect(targetsOf(fading)).toBe('Opacity,PositionX');
      await render(<SizeScene layout={FADE_REPLACEMENT} left={START_LEFT} />);
      await wait(6 * FRAME_MS);
      const replaced = await sample(tag, 'Opacity');
      expect(isNear(replaced.presentation[0], 1)).toBe(true);
      expect(targetsOf(replaced)).toBe('PositionX');
      expect(await waitForCallbacks(['replacing:true'])).toBe('');
      await wait(10 * FRAME_MS);
      const events = await takeTraceWithIgnoredEndsOf(tag);
      expectCompletedTracks(events, 2);
      await expectAtModelWithNoPlayback(tag);
      expect(callbacks).toBe(['replacing:true']);
      await render(null);
    }
  );

  movingGeometryTest(
    'a native form read after the end of its timed tracks reports no route',
    async () => {
      const tag = await renderBox();
      await render(<Scene left={END_LEFT} />);
      await wait(DURATION * 1.5);
      const events = await takeTrace();
      const ended = await sample(tag, 'PositionX');
      await expect(() => routeOf(events, tag, 'PositionX', [ended])).toThrow(
        'no immediate end'
      );
      await render(null);
    }
  );

  test('a form that the route table refuses reports FRAME-DRIVEN', async () => {
    const layout = LinearTransition.duration(REFUSED_DURATION).easing(
      Easing.linear
    );
    const tag = await mountScene(
      <SizeScene style={REFUSED_STYLE} layout={layout} />
    );
    await render(
      <SizeScene style={REFUSED_STYLE} layout={layout} width={2 * BOX_SIZE} />
    );
    const samples = await samplesAtParts(tag, 'Size', REFUSED_DURATION);
    const events = await takeTrace();
    const route = routeOf(events, tag, 'Size', samples, isOnRefusedTimeline);
    if (route.kind !== 'frame-driven') {
      throw new Error(`The refused form reports ${route.kind}.`);
    }
    expect(refusalOf(route.refusal)).toBe(
      PLAYS_SIZE_CHANGE ? BUILD_REFUSAL : SIZE_REFUSAL_BEFORE_BUILD
    );
    await wait(REFUSED_DURATION);
    await render(null);
  });

  for (const pixels of [1, 2]) {
    const isNative = playsSizeChangeOf(pixels * ONE_PIXEL);
    const refusal = isNative ? undefined : SIZE_REFUSAL_BEFORE_BUILD;
    test(`a width change of ${pixels} px ${routeNameOf(refusal)} and ends at the end width`, async () => {
      const layout = LinearTransition.duration(PIXEL_DURATION).easing(
        Easing.linear
      );
      const startWidth = PixelRatio.roundToNearestPixel(BOX_SIZE);
      const endWidth = startWidth + pixels * ONE_PIXEL;
      const tag = await mountScene(
        <SizeScene layout={layout} width={startWidth} />
      );
      await render(<SizeScene layout={layout} width={endWidth} />);
      await wait(PIXEL_DURATION / 2);
      const middle = await sample(tag, 'Width');
      await wait(PIXEL_DURATION);
      expectStartRoute((await takeTraceOf(tag)).filter(isHostEvent), refusal);
      if (isNative && !PLAYS_SIZE_CHANGE) {
        expect(isNear(middle.presentation[0], endWidth)).toBe(true);
      }
      const end = await sample(tag, 'Width');
      expect(isNear(end.model[0], endWidth)).toBe(true);
      expect(isNear(end.presentation[0], endWidth)).toBe(true);
      await render(null);
    });
  }

  if (PLAYS_SIZE_CHANGE) {
    test('a Bezier width stays native when the curve stays positive but a control point does not', async () => {
      const layout = LinearTransition.duration(PIXEL_DURATION).easing(
        Easing.bezier(0.68, -0.6, 0.32, 1.6)
      );
      const tag = await mountScene(<SizeScene layout={layout} width={10} />);
      await render(<SizeScene layout={layout} width={100} />);
      await wait(PIXEL_DURATION * 1.5);
      expectStartRoute((await takeTraceOf(tag)).filter(isHostEvent), undefined);
      expect(isNear((await sample(tag, 'Width')).presentation[0], 100)).toBe(
        true
      );
      await render(null);
    });
  }

  test(`a width sequence within 1 px of the end at each segment end, with a Bezier segment that passes 1.5 px, ${routeNameOf(buildRefusalUnless(PLAYS_SIZE_CHANGE))} and ends at the end width`, async () => {
    const endWidth = PixelRatio.roundToNearestPixel(BOX_SIZE) + ONE_PIXEL;
    const layout = layoutOf({
      width: {
        initial: 2 * ONE_PIXEL,
        via: [
          {
            to: -ONE_PIXEL,
            easing: Easing.bezier(1 / 3, 0, 2 / 3, 3),
            duration: PIXEL_DURATION / 2,
          },
        ],
        duration: PIXEL_DURATION / 2,
      },
    });
    const tag = await mountScene(
      <SizeScene layout={layout} width={endWidth - ONE_PIXEL} />
    );
    await render(<SizeScene layout={layout} width={endWidth} />);
    await wait(PIXEL_DURATION * 1.5);
    expectStartRoute(
      (await takeTraceOf(tag)).filter(isHostEvent),
      buildRefusalUnless(PLAYS_SIZE_CHANGE)
    );
    const end = await sample(tag, 'Width');
    expect(isNear(end.model[0], endWidth)).toBe(true);
    expect(isNear(end.presentation[0], endWidth)).toBe(true);
    await render(null);
  });

  test(`an entering width track from 1 pt to 1.005 pt with a Bezier that takes it below 0 ${routeNameOf(BUILD_REFUSAL)}`, async () => {
    const width = PixelRatio.roundToNearestPixel(1);
    const entering = entryExitOf({
      width: {
        initial: 0,
        to: 0.005,
        easing: Easing.bezier(1 / 3, -1000, 2 / 3, -1000),
        duration: PIXEL_DURATION,
      },
    });
    await render(null);
    await takeTrace();
    await render(<EnteringScene isMounted width={width} entering={entering} />);
    const tag = getTestComponent(BOX_REF).getTag();
    await wait(PIXEL_DURATION * 1.5);
    expectStartRoute(
      (await takeTraceOf(tag)).filter(isHostEvent),
      BUILD_REFUSAL
    );
    await render(null);
  });

  test(`an exiting width track that ends 79 px from the mounted width ${routeNameOf(buildRefusalUnless(PLAYS_SIZE_CHANGE))}`, async () => {
    const width = PixelRatio.roundToNearestPixel(BOX_SIZE);
    const exiting = entryExitOf({
      width: {
        initial: -80 * ONE_PIXEL,
        to: -79 * ONE_PIXEL,
        duration: PIXEL_DURATION,
      },
      opacity: { initial: 1, to: 0.2, duration: 2 * PIXEL_DURATION },
    });
    const tag = await mountScene(
      <EnteringScene isMounted width={width} exiting={exiting} />
    );
    await render(
      <EnteringScene isMounted={false} width={width} exiting={exiting} />
    );
    await wait(2 * PIXEL_DURATION + 300);
    expectStartRoute(
      (await takeTraceOf(tag)).filter(isHostEvent),
      buildRefusalUnless(PLAYS_SIZE_CHANGE)
    );
    expect(await hasView(tag)).toBe(false);
    await render(null);
  });

  for (const [name, entering, refusal] of [
    ['FadeIn', FadeIn.duration(DURATION), undefined],
    [
      'FadeIn.frameDriven()',
      FadeIn.duration(DURATION).frameDriven(),
      CONFIG_REFUSAL,
    ],
    ['LightSpeedInRight', LightSpeedInRight.duration(DURATION), CONFIG_REFUSAL],
  ] as const) {
    test(`an entering ${name} ${routeNameOf(refusal)} and calls back with true`, async () => {
      await render(null);
      await takeTrace();
      callbacks.length = 0;
      await render(
        <EnteringScene
          isMounted
          entering={entering.withCallback(callbackOf(name))}
        />
      );
      const tag = getTestComponent(BOX_REF).getTag();
      expect(await waitForCallbacks([`${name}:true`])).toBe('');
      expectStartRoute((await takeTraceOf(tag)).filter(isHostEvent), refusal);
      await render(null);
    });
  }

  test('a frame-driven exit of a view in a native entering calls back with true', async () => {
    const entering = FadeIn.duration(DURATION);
    const exiting = FadeOut.duration(DURATION)
      .frameDriven()
      .withCallback(callbackOf('exiting'));
    await render(null);
    await takeTrace();
    callbacks.length = 0;
    await render(
      <EnteringScene isMounted entering={entering} exiting={exiting} />
    );
    const tag = getTestComponent(BOX_REF).getTag();
    await wait(DURATION / 2);
    await render(
      <EnteringScene isMounted={false} entering={entering} exiting={exiting} />
    );
    expect(await waitForCallbacks(['exiting:true'])).toBe('');
    const trace = await takeTraceOf(tag);
    expect(
      trace.some(
        ({ event, target }) =>
          event === 'LayoutLeafCaptured' && target === 'Opacity'
      )
    ).toBe(true);
    const events = trace.filter(isHostEvent);
    expect(events.filter(({ event }) => event === 'Admitted').length).toBe(1);
    expect(events.filter(isStartRefusal).map(refusalOf).join(' > ')).toBe(
      CONFIG_REFUSAL
    );
    expect(await leaves(tag)).toBe(true);
    await render(null);
  });

  test('a frame-driven exit in the JS task of a layout change of its view calls back with true', async () => {
    await render(null);
    callbacks.length = 0;
    await render(<MoveThenRemoveScene />);
    const tag = getTestComponent(BOX_REF).getTag();
    moveThenRemove.move();
    expect(await waitForCallbacks(['marked exit:true'])).toBe('');
    expect(await leaves(tag)).toBe(true);
    await render(null);
  });

  test('a Keyframe that gets frameDriven() after a view has it as exiting keeps that exit native', async () => {
    const keyframe = new Keyframe({
      0: { opacity: 1 },
      100: { opacity: 0.2 },
    }).duration(DURATION);
    await render(null);
    await render(<PairScene first={keyframe} />);
    const tag = getTestComponent(FIRST_REF).getTag();
    await render(
      <PairScene first={keyframe} second={keyframe.frameDriven()} />
    );
    await takeTrace();
    await render(<PairScene second={keyframe} />);
    await wait(DURATION + 300);
    expectStartRoute((await takeTraceOf(tag)).filter(isHostEvent), undefined);
    await render(null);
  });

  test('an exiting builder whose build gives a shared worklet starts natively', async () => {
    const { native } = sharedWorkletExitsOf();
    await render(null);
    const tag = await mountScene(<PairScene first={native} />, FIRST_REF);
    expect(await hasView(tag)).toBe(true);
    await render(<PairScene />);
    expect(await leaves(tag, DURATION + 1000)).toBe(true);
    expectStartRoute((await takeTraceOf(tag)).filter(isHostEvent), undefined);
    await render(null);
  });

  for (const [firstRoute, secondRoute] of [
    ['frameDriven', 'native'],
    ['native', 'frameDriven'],
  ] as const) {
    test(`two exiting builders with one worklet, the ${firstRoute} one registered first, each take their own route`, async () => {
      const exits = sharedWorkletExitsOf();
      await render(null);
      const firstTag = await mountScene(
        <PairScene first={exits[firstRoute]} />,
        FIRST_REF
      );
      await render(
        <PairScene first={exits[firstRoute]} second={exits[secondRoute]} />
      );
      const secondTag = getTestComponent(SECOND_REF).getTag();
      await afterMountOf(() => sample(secondTag, 'Opacity'));
      expect(await hasView(firstTag)).toBe(true);
      await takeTrace();
      await render(<PairScene />);
      expect(await leaves(firstTag, DURATION + 1000)).toBe(true);
      expect(await leaves(secondTag, DURATION + 1000)).toBe(true);
      const events = (await takeTrace()).filter(isHostEvent);
      const eventsOf = (tag: number) =>
        events.filter((event) => event.tag === tag);
      expectStartRoute(eventsOf(firstTag), REFUSAL_OF_EXIT[firstRoute]);
      expectStartRoute(eventsOf(secondTag), REFUSAL_OF_EXIT[secondRoute]);
      await render(null);
    });
  }
});

describe('native layout route: platform transform rules', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  movingGeometryTest(
    'a moving rotateX reports its platform route and ends at the end frame',
    async () => {
      const layout = layoutOf(
        { originX: {} },
        {
          transform: { operations: [['rotateX', '45deg', '0deg']] },
        }
      );
      const tag = await mountScene(<Scene left={START_LEFT} layout={layout} />);
      const offset = await offsetOf(tag);
      await render(<Scene left={END_LEFT} layout={layout} />);
      await wait(DURATION + 200);
      const events = (await takeTraceOf(tag)).filter(isHostEvent);
      if (PLAYS_3D_OPERATIONS) {
        expect(events.filter(({ event }) => event === 'Admitted').length).toBe(
          1
        );
        expect(events.filter(isStartRefusal).length).toBe(0);
      } else {
        const refusals = events.filter(isStartRefusal);
        expect(refusals.length).toBe(1);
        expect(refusals[0].buildFailure).toBe('UnsupportedTarget');
        expect(refusals[0].buildFailureCause).toBe('NonPlanarTransform');
        expect(events.filter(({ event }) => event === 'Admitted').length).toBe(
          0
        );
      }
      await expectShownAt(tag, END_LEFT + offset);
      await render(null);
    }
  );

  test(`a FlipInXUp entering that ends with a perspective over the identity model ${PLAYS_3D_OPERATIONS ? 'starts natively' : 'stays frame-driven with UnsupportedTarget'}`, async () => {
    await render(null);
    await takeTrace();
    callbacks.length = 0;
    await render(
      <EnteringScene
        isMounted
        entering={FlipInXUp.duration(DURATION).withCallback(
          callbackOf('FlipInXUp')
        )}
      />
    );
    const tag = getTestComponent(BOX_REF).getTag();
    expect(await waitForCallbacks(['FlipInXUp:true'])).toBe('');
    expectStartRoute(
      (await takeTraceOf(tag)).filter(isHostEvent),
      buildRefusalUnless(PLAYS_3D_OPERATIONS)
    );
    await render(null);
  });

  if (!PLAYS_3D_OPERATIONS) {
    return;
  }
  for (const [name, entering, mountedTransform] of [
    ['rotateX(180deg)', rotateXEntering, [{ scaleY: -1 }]],
    ['scaleY(-1)', scaleYEntering, [{ rotateX: '180deg' }]],
  ] as const) {
    test(`an entering ${name} over the other face of a hidden backface ${routeNameOf(ENDPOINT_REFUSAL)} and calls back with true`, async () => {
      await render(null);
      await takeTrace();
      callbacks.length = 0;
      await render(
        <EnteringScene
          isMounted
          entering={entering}
          style={{ backfaceVisibility: 'hidden', transform: mountedTransform }}
        />
      );
      const tag = getTestComponent(BOX_REF).getTag();
      expect(await waitForCallbacks([`${name}:true`])).toBe('');
      expectStartRoute(
        (await takeTraceOf(tag)).filter(isHostEvent),
        ENDPOINT_REFUSAL
      );
      await render(null);
    });
  }
});

describe('native layout route: request rate and delayed jumps', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  movingGeometryTest(
    'a layout change in each frame plays natively up to the request rate and then frame-driven',
    async () => {
      const tag = await mountScene(
        <RateBox left={START_LEFT} cssDuration={RATE_LOOP_MS} />
      );
      const offset = await offsetOf(tag);
      await render(<RateBox left={END_LEFT} cssDuration={RATE_LOOP_MS} />);
      await wait(RATE_LOOP_MS + DURATION + 200);
      const starts = (await takeTraceOf(tag)).filter(isLayoutStartOutcome);
      const firstRateRefusal = starts.findIndex(isRateRefusal);
      const windowEndingAt = (index: number) =>
        starts[index].monotonicTimeMs -
        starts[index - REQUESTS_PER_WINDOW + 1].monotonicTimeMs;
      expect(firstRateRefusal >= REQUESTS_PER_WINDOW - 1).toBe(true);
      expect(windowEndingAt(firstRateRefusal) < RATE_WINDOW_MS + FRAME_MS).toBe(
        true
      );
      if (firstRateRefusal > REQUESTS_PER_WINDOW - 1) {
        expect(windowEndingAt(firstRateRefusal - 1) > RATE_WINDOW_MS / 2).toBe(
          true
        );
      }
      expect(
        starts
          .slice(0, firstRateRefusal)
          .every(({ event }) => event === 'Admitted')
      ).toBe(true);
      expect(
        starts.slice(firstRateRefusal).some(({ event }) => event === 'Admitted')
      ).toBe(false);
      await expectShownAt(tag, END_LEFT + offset);
      await render(null);
    }
  );

  movingGeometryTest('ten layout changes per second stay native', async () => {
    const tag = await mountScene(<RateBox left={START_LEFT} />);
    for (let step = 1; step <= TEN_HZ_REQUESTS; step++) {
      await render(<RateBox left={step % 2 === 0 ? START_LEFT : END_LEFT} />);
      await wait(100);
    }
    await wait(DURATION + 200);
    const starts = (await takeTraceOf(tag)).filter(isLayoutStartOutcome);
    expect(starts.filter(({ event }) => event === 'Admitted').length).toBe(
      TEN_HZ_REQUESTS
    );
    expect(starts.filter(isRateRefusal).length).toBe(0);
    await render(null);
  });

  movingGeometryTest(
    'the native route takes a view again after a second with no layout change',
    async () => {
      const tag = await mountScene(
        <RateBox left={START_LEFT} cssDuration={RATE_LOOP_MS} />
      );
      await render(<RateBox left={END_LEFT} cssDuration={RATE_LOOP_MS} />);
      await wait(RATE_LOOP_MS + DURATION + 1200);
      const loop = (await takeTraceOf(tag)).filter(isLayoutStartOutcome);
      expect(loop.some(isRateRefusal)).toBe(true);
      await render(<RateBox left={START_LEFT} cssDuration={RATE_LOOP_MS} />);
      await wait(DURATION + 200);
      const starts = (await takeTraceOf(tag)).filter(isLayoutStartOutcome);
      expect(starts[0]?.event).toBe('Admitted');
      await render(null);
    }
  );

  movingGeometryTest(
    'a delayed jump on each leaf plays frame-driven and ends at the end frame',
    async () => {
      const tag = await mountScene(
        <Scene left={START_LEFT} layout={delayedMoveOf(0)} />
      );
      const offset = await offsetOf(tag);
      await render(<Scene left={END_LEFT} layout={delayedMoveOf(0)} />);
      await wait(JUMP_DELAY_MS + 200);
      const events = (await takeTraceOf(tag)).filter(isHostEvent);
      expect(events.filter(isStartRefusal).map(refusalOf).join(' > ')).toBe(
        'LayoutBuildFailed:UnsupportedTrackForm'
      );
      expect(events.filter(({ event }) => event === 'Admitted').length).toBe(0);
      await expectShownAt(tag, END_LEFT + offset);
      await render(null);
    }
  );

  movingGeometryTest('a delayed timing of 300 ms starts natively', async () => {
    const tag = await mountScene(
      <Scene left={START_LEFT} layout={delayedMoveOf(JUMP_DELAY_MS)} />
    );
    await render(
      <Scene left={END_LEFT} layout={delayedMoveOf(JUMP_DELAY_MS)} />
    );
    await wait(2 * JUMP_DELAY_MS + 4 * FRAME_MS);
    const events = (await takeTraceOf(tag)).filter(isHostEvent);
    expect(events.filter(isStartRefusal).length).toBe(0);
    expect(events.filter(({ event }) => event === 'Admitted').length).toBe(1);
    await render(null);
  });
});

const REFUSED_DURATION = 1200;
const PIXEL_DURATION = 600;
// The route table keeps a size change of a view with an elliptical radius on the frame driver.
const REFUSED_STYLE = { borderRadius: '30%' } as const;
// The extremes of the measured and inferred lag of the frame driver from the refusal, in whole display
// frames.
const FRAME_DRIVER_EARLY_MS = 2 * FRAME_MS;
const FRAME_DRIVER_LATE_MS = 5 * FRAME_MS;

function isOnRefusedTimeline(
  { model: [width] }: { model: number[] },
  sinceRefusalMs: number
) {
  const widthAt = (timeMs: number) =>
    BOX_SIZE + BOX_SIZE * Math.min(1, Math.max(0, timeMs / REFUSED_DURATION));
  return (
    width >= widthAt(sinceRefusalMs - FRAME_DRIVER_LATE_MS) &&
    width <= widthAt(sinceRefusalMs + FRAME_DRIVER_EARLY_MS)
  );
}

const BUILD_REFUSAL = 'LayoutBuildFailed:UnsupportedTarget';
/**
 * Android refuses a layout change of the frame size by more than one pixel
 * before the build.
 */
const SIZE_REFUSAL_BEFORE_BUILD = 'LayoutStartRefused:SizeBeyondOnePixel';
const CONFIG_REFUSAL = 'LayoutStartRefused:FrameDrivenByConfig';
const ENDPOINT_REFUSAL = 'LayoutBuildFailed:EndpointMismatch';
type StartRefusal =
  | typeof BUILD_REFUSAL
  | typeof ENDPOINT_REFUSAL
  | typeof SIZE_REFUSAL_BEFORE_BUILD
  | typeof CONFIG_REFUSAL;

const buildRefusalUnless = (isNative: boolean) =>
  isNative ? undefined : BUILD_REFUSAL;

const isStartRefusal = ({ event }: TraceEvent) =>
  event === 'LayoutBuildFailed' || event === 'LayoutStartRefused';

const refusalOf = ({ event, buildFailure, startRefusal }: TraceEvent) =>
  `${event}:${startRefusal ?? buildFailure}`;

function routeNameOf(refusal: StartRefusal | undefined) {
  if (refusal === undefined) {
    return 'starts natively';
  }
  return `stays frame-driven with ${refusal.split(':')[1]}`;
}

function expectStartRoute(
  events: TraceEvent[],
  refusal: StartRefusal | undefined
) {
  const admitted = events.filter(({ event }) => event === 'Admitted');
  expect(admitted.length).toBe(refusal === undefined ? 1 : 0);
  expect(events.filter(isStartRefusal).map(refusalOf).join(' > ')).toBe(
    refusal ?? ''
  );
}

/** One sample of a target at one third and at two thirds of a time from now. */
async function samplesAtParts(tag: number, target: string, durationMs: number) {
  const startMs = performance.now();
  const samples: TargetSample[] = [];
  for (const part of [1 / 3, 2 / 3]) {
    await wait(Math.max(0, startMs + part * durationMs - performance.now()));
    samples.push(await sample(tag, target));
  }
  return samples;
}

function EnteringScene({
  isMounted,
  ...box
}: Pick<SizeBoxProps, 'entering' | 'exiting' | 'width' | 'style'> & {
  isMounted: boolean;
}) {
  return (
    <View style={styles.container}>{isMounted && <SizeBox {...box} />}</View>
  );
}

const moveThenRemove = { move: () => {} };
const MOVE_LAYOUT = LinearTransition.duration(DURATION);
const MARKED_EXIT = FadeOut.duration(DURATION)
  .frameDriven()
  .withCallback(callbackOf('marked exit'));

/** The JS task that commits a move of the view also commits its removal. */
function MoveThenRemoveScene() {
  const [isMoved, setIsMoved] = useState(false);
  const [isMounted, setIsMounted] = useState(true);
  moveThenRemove.move = () => setIsMoved(true);
  useLayoutEffect(() => {
    if (isMoved) {
      setIsMounted(false);
    }
  }, [isMoved]);
  return (
    <View style={styles.container}>
      {isMounted && (
        <SizeBox
          left={isMoved ? END_LEFT : START_LEFT}
          layout={MOVE_LAYOUT}
          exiting={MARKED_EXIT}
        />
      )}
    </View>
  );
}

const FIRST_REF = 'first';
const SECOND_REF = 'second';

function PairScene({
  first,
  second,
}: {
  first?: SizeBoxProps['exiting'];
  second?: SizeBoxProps['exiting'];
}) {
  return (
    <View style={styles.container}>
      {first && <SizeBox refName={FIRST_REF} exiting={first} />}
      {second && <SizeBox refName={SECOND_REF} exiting={second} />}
    </View>
  );
}

function sharedWorkletExitsOf() {
  const worklet = FadeOut.duration(DURATION).build();
  class SharedWorkletFadeOut extends FadeOut {
    build = () => worklet;
  }
  return {
    native: new SharedWorkletFadeOut(),
    frameDriven: new SharedWorkletFadeOut().frameDriven(),
  };
}

const REFUSAL_OF_EXIT = {
  native: undefined,
  frameDriven: CONFIG_REFUSAL,
} as const;

const onImmediateEnd = callbackOf('immediate');

function immediateEntering(values: EntryAnimationsValues) {
  'worklet';
  return {
    callback: onImmediateEnd,
    initialValues: { opacity: 0.2, originX: values.targetOriginX - 80 },
    animations: {
      opacity: withTiming(1, { duration: 0 }),
      originX: withTiming(values.targetOriginX, { duration: 0 }),
    },
  };
}

const onRotateXEnd = callbackOf('rotateX(180deg)');

function rotateXEntering() {
  'worklet';
  return {
    callback: onRotateXEnd,
    initialValues: { transform: [{ rotateX: '0deg' }] },
    animations: {
      transform: [{ rotateX: withTiming('180deg', { duration: DURATION }) }],
    },
  };
}

const onScaleYEnd = callbackOf('scaleY(-1)');

function scaleYEntering() {
  'worklet';
  return {
    callback: onScaleYEnd,
    initialValues: { transform: [{ scaleY: 1 }] },
    animations: {
      transform: [{ scaleY: withTiming(-1, { duration: DURATION }) }],
    },
  };
}

const ENTRY_CALLBACK_ERROR = 'An entry callback failed.';
const onThrowingEnd = callbackOf('throwing');

function throwingEntering(values: EntryAnimationsValues) {
  'worklet';
  return {
    ...immediateEntering(values),
    callback(finished: boolean) {
      onThrowingEnd(finished);
      throw new Error(ENTRY_CALLBACK_ERROR);
    },
  };
}

const FADE_MS = 4 * DURATION;
const DELAYED_FADE = layoutOf({
  originX: { duration: FADE_MS },
  opacity: { initial: 0.2, to: 1, duration: FADE_MS, delays: [FRAME_MS] },
});
const FADE_REPLACEMENT = layoutOf(
  { originX: {}, opacity: { initial: 0.5, to: 1, duration: 0 } },
  { name: 'replacing' }
);

async function takeTraceWithIgnoredEndsOf(tag: number) {
  return (await takeTrace({ keepsIgnoredEnds: true })).filter(
    (event) => event.tag === tag
  );
}

const targetsOf = ({ playbacks }: TargetSample) =>
  playbacks
    .map(({ target }) => target)
    .sort()
    .join();

function expectCompletedTracks(events: TraceEvent[], expectedStarts: number) {
  const starts = events.filter(({ event }) => event === 'Admitted');
  expect(starts.length).toBe(expectedStarts);
  expect(events.some(({ event }) => event === 'TrackEndIgnored')).toBe(false);
  const last = starts[expectedStarts - 1];
  const ends = events
    .filter(
      ({ event, generation }) =>
        event === 'TrackEnded' && generation === last?.generation
    )
    .map(({ target, finished }) => `${target}:${finished}`)
    .sort();
  expect(ends).toBe(['Opacity:true', 'PositionX:true']);
}

async function expectAtModelWithNoPlayback(tag: number) {
  const opacity = await sample(tag, 'Opacity');
  expect(isNear(opacity.model[0], 1)).toBe(true);
  expect(isNear(opacity.presentation[0], 1)).toBe(true);
  expect(opacity.playbacks.length).toBe(0);
  await expectShownAt(tag, (await sample(tag, 'PositionX')).model[0]);
}

const REQUESTS_PER_WINDOW = 5;
const RATE_WINDOW_MS = 250;
const TEN_HZ_REQUESTS = 40;
/** A CSS transition of `marginLeft` that asks for a layout change in each frame. */
const RATE_LOOP_MS = 1000;
const JUMP_DELAY_MS = 300;
const RATE_LAYOUT = LinearTransition.duration(DURATION).easing(Easing.linear);

const isLayoutStartOutcome = (event: TraceEvent) =>
  event.event === 'Admitted' || isStartRefusal(event);

const isRateRefusal = ({ event, startRefusal }: TraceEvent) =>
  event === 'LayoutStartRefused' && startRefusal === 'RequestRate';

/**
 * Each leaf of the move is a timing of `durationMs` after a delay of
 * `JUMP_DELAY_MS`; 0 ms is a jump.
 */
function delayedMoveOf(durationMs: number) {
  return (values: LayoutAnimationsValues) => {
    'worklet';
    return {
      initialValues: {
        originX: values.currentOriginX,
        originY: values.currentOriginY,
      },
      animations: {
        originX: withDelay(
          JUMP_DELAY_MS,
          withTiming(values.targetOriginX, { duration: durationMs })
        ),
        originY: withDelay(
          JUMP_DELAY_MS,
          withTiming(values.targetOriginY, { duration: durationMs })
        ),
      },
    };
  };
}

/** The model x of the view minus its `marginLeft`. */
async function offsetOf(tag: number) {
  return (await sample(tag, 'PositionX')).model[0] - START_LEFT;
}

async function expectShownAt(tag: number, x: number) {
  const end = await sample(tag, 'PositionX');
  expect(Math.abs(end.model[0] - x) <= POSITION_TOLERANCE).toBe(true);
  expect(Math.abs(end.presentation[0] - x) <= POSITION_TOLERANCE).toBe(true);
}

function RateBox({
  left,
  cssDuration,
}: {
  left: number;
  cssDuration?: number;
}) {
  const ref = useTestRef(BOX_REF);
  return (
    <View style={styles.container}>
      <Animated.View
        ref={ref}
        layout={RATE_LAYOUT}
        style={[
          styles.box,
          { marginLeft: left },
          cssDuration !== undefined && {
            transitionProperty: 'marginLeft',
            transitionDuration: cssDuration,
            transitionTimingFunction: 'linear',
          },
        ]}
      />
    </View>
  );
}
