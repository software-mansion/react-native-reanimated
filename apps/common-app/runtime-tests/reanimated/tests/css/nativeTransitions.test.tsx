import type { ComponentRef } from 'react';
import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  findNodeHandle,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { CSSTransitionProperties } from 'react-native-reanimated';
import Animated, {
  createAnimatedComponent,
  linear,
  steps,
} from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import {
  isSecondSurfaceAvailable,
  startSecondSurface,
  stopSecondSurface,
} from '../../../ReJest/secondSurface';
import {
  describeWithClock,
  endFaultOf,
  entryExitOf,
  hasNativeLayoutRoute,
  layoutOf,
  narrowClockOffset,
  REMOVES_TRACKS_OUT_OF_WINDOW,
  takeTraceUntil,
} from '../layoutAnimations/nativeLayoutTestKit';
import type { TraceEvent } from '../nativeAnimationObservation';
import {
  CSS_HOST_TIMING_KINDS,
  hasNativeCSSTransitions,
  nativeAnimationHostExists,
  sample,
  takeTrace,
} from '../nativeAnimationObservation';

const BOX_REF = 'CSSNativeTransitionBox';
const SECOND_SURFACE_BOX_REF = 'CSSNativeTransitionSecondSurfaceBox';
const DURATION = 400;
const FOCUSED_OPACITY = 0.4;

const LONG_DURATION = 5 * DURATION;
const LONG_TRANSITION: CSSTransitionProperties = {
  transitionProperty: 'opacity',
  transitionDuration: LONG_DURATION,
};
const FADE_IN = entryExitOf({
  opacity: { initial: 0, to: 1, duration: 2 * DURATION },
});
const FADING_MOVE = layoutOf({
  opacity: { initial: 1, to: 0.2, duration: DURATION },
});

const AnimatedTextInput = createAnimatedComponent(TextInput);

async function takeTraceOf(tag: number) {
  return (await takeTrace()).filter((event) => event.tag === tag);
}

function summarize(events: TraceEvent[]) {
  return events
    .map(({ event, finished, outcome, reason }) =>
      [event, finished, outcome, reason]
        .filter((part) => part !== undefined)
        .join(':')
    )
    .join(' > ');
}

/** Reads the opacity on screen about one time in each frame. */
async function readShownOpacities(tag: number, durationMs: number) {
  const opacities: number[] = [];
  const endMs = performance.now() + durationMs;
  while (performance.now() < endMs) {
    opacities.push((await sample(tag, 'Opacity')).presentation[0]);
    await waitForFrames(1);
  }
  return opacities;
}

/**
 * Checks a run of `LONG_TRANSITION` from 1 to 0.2 that the host ended. The
 * layout track on the opacity ends before the first read.
 */
async function expectRunContinuesOnLoop(expectedTrace: string) {
  const tag = getTestComponent(BOX_REF).getTag();
  const takeRunTrace = async () =>
    (await takeTraceOf(tag)).filter(({ owner }) => owner === 'CSSTransition');

  await wait(LONG_DURATION / 2);
  const halfway = await sample(tag, 'Opacity');
  const run = await takeRunTrace();
  expect(summarize(run)).toBe(expectedTrace);
  const elapsedMs = halfway.monotonicTimeMs - (run[0]?.monotonicTimeMs ?? NaN);
  const expectedOpacity = 1 - 0.8 * (elapsedMs / LONG_DURATION);
  expect(halfway.playbacks.length).toBe(0);
  expect(halfway.presentation[0]).toBeWithinRange(
    expectedOpacity - 0.1,
    expectedOpacity + 0.1
  );

  await wait(LONG_DURATION * 0.75);
  const end = await sample(tag, 'Opacity');
  expect(end.playbacks.length).toBe(0);
  expect(end.presentation[0]).toBeWithinRange(0.19, 0.21);
  expect(summarize(await takeRunTrace())).toBe('');
}

function Box({
  opacity,
  marginLeft = 0,
  transition = { transitionProperty: 'opacity' },
  ...layoutAnimations
}: {
  opacity: number;
  marginLeft?: number;
  transition?: CSSTransitionProperties;
} & Pick<React.ComponentProps<typeof Animated.View>, 'entering' | 'layout'>) {
  const ref = useTestRef(BOX_REF);
  return (
    <View>
      <Animated.View
        ref={ref}
        {...layoutAnimations}
        style={[
          styles.box,
          {
            opacity,
            marginLeft,
            transitionDuration: DURATION,
            transitionTimingFunction: 'linear',
          },
          transition,
        ]}
      />
    </View>
  );
}

const scrollRef = React.createRef<ComponentRef<typeof ScrollView>>();

function ClippedBox({ opacity }: { opacity: number }) {
  const ref = useTestRef(BOX_REF);
  return (
    <ScrollView ref={scrollRef} removeClippedSubviews style={styles.scroll}>
      <Animated.View
        ref={ref}
        style={[
          styles.box,
          {
            opacity,
            transitionProperty: 'opacity',
            transitionDuration: DURATION,
            transitionTimingFunction: 'linear',
          },
        ]}
      />
      <View style={styles.scrollFiller} />
    </ScrollView>
  );
}

function ClippedInput({ opacity }: { opacity: number }) {
  return (
    <ScrollView ref={scrollRef} removeClippedSubviews style={styles.scroll}>
      <FocusableInput opacity={opacity} />
      <View style={styles.scrollFiller} />
    </ScrollView>
  );
}

const nestedTextRef = React.createRef<ComponentRef<typeof Text>>();

// A nested text has a view tag and no native view.
function NestedText({ opacity }: { opacity: number }) {
  return (
    <Text>
      <Animated.Text
        ref={nestedTextRef}
        style={{
          opacity,
          transitionProperty: 'opacity',
          transitionDuration: DURATION,
          transitionTimingFunction: 'linear',
        }}>
        text
      </Animated.Text>
    </Text>
  );
}

const inputRef = React.createRef<ComponentRef<typeof TextInput>>();
const plainInputRef = React.createRef<ComponentRef<typeof TextInput>>();

function FocusableInput({ opacity }: { opacity: number }) {
  return (
    <>
      <AnimatedTextInput
        ref={inputRef}
        style={[
          styles.box,
          {
            opacity: { default: opacity, ':focus': FOCUSED_OPACITY },
            transitionProperty: 'opacity',
            transitionDuration: DURATION,
            transitionTimingFunction: 'linear',
          },
        ]}
      />
      <TextInput ref={plainInputRef} style={styles.box} />
    </>
  );
}

type SecondSurfaceStyle = { opacity: number; backgroundColor: string };

/**
 * Resolves after React commits the new style, so CSS has given its start to the
 * host.
 */
let commitSecondSurfaceStyle: (
  change: Partial<SecondSurfaceStyle>
) => Promise<void> = () => Promise.resolve();

function SecondSurfaceBox() {
  const [style, setStyle] = useState<SecondSurfaceStyle>({
    opacity: 1,
    backgroundColor: 'navy',
  });
  const ref = useTestRef(SECOND_SURFACE_BOX_REF);
  const onCommit = useRef<() => void>(undefined);
  commitSecondSurfaceStyle = (change) =>
    new Promise((resolve) => {
      onCommit.current = resolve;
      setStyle((current) => ({ ...current, ...change }));
    });
  useLayoutEffect(() => {
    onCommit.current?.();
    onCommit.current = undefined;
  }, [style]);
  return (
    <Animated.View
      ref={ref}
      style={[
        styles.box,
        style,
        {
          transitionProperty: ['opacity', 'backgroundColor'],
          transitionDuration: DURATION,
          transitionTimingFunction: 'linear',
        },
      ]}
    />
  );
}

async function renderBoxAndStart(transition?: CSSTransitionProperties) {
  await render(<Box opacity={1} transition={transition} />);
  await wait(50);
  await takeTrace();
  await render(<Box opacity={0.2} transition={transition} />);
  return getTestComponent(BOX_REF).getTag();
}

async function expectRunOnLoop(
  transitionTimingFunction: CSSTransitionProperties['transitionTimingFunction']
) {
  const hasHost = await nativeAnimationHostExists();
  const tag = await renderBoxAndStart({
    transitionProperty: 'opacity',
    transitionTimingFunction,
  });
  await wait(DURATION * 0.6);
  if (hasHost) {
    expect(summarize(await takeTraceOf(tag))).toBe('');
  }
  // With synchronous props the loop writes the view and not the shadow tree.
  const shownOpacity = hasHost
    ? (await sample(tag, 'Opacity')).presentation[0]
    : Number(await getTestComponent(BOX_REF).getAnimatedStyle('opacity'));
  expect(shownOpacity).toBeWithinRange(0.21, 0.99);
}

async function expectRunOnHost(
  transitionTimingFunction: CSSTransitionProperties['transitionTimingFunction']
) {
  if (!(await nativeAnimationHostExists())) {
    return;
  }
  const tag = await renderBoxAndStart({
    transitionProperty: 'opacity',
    transitionTimingFunction,
  });
  await wait(DURATION * 0.6);
  expect(summarize(await takeTraceOf(tag))).toBe(
    'Received > TrackStarted > Admitted'
  );
  await wait(DURATION);
  expect(summarize(await takeTraceOf(tag))).toBe(
    'TrackEnded:true > Ended:Finished:None'
  );
}

/**
 * The route table of the platform plays the timing kind
 * (`CSS_HOST_TIMING_KINDS`).
 */
async function expectRouteOfTimingKind(
  kind: string,
  transitionTimingFunction: CSSTransitionProperties['transitionTimingFunction']
) {
  if (CSS_HOST_TIMING_KINDS.includes(kind)) {
    await expectRunOnHost(transitionTimingFunction);
  } else {
    await expectRunOnLoop(transitionTimingFunction);
  }
}

describeWithClock('CSS transitions on the shared native animation host', () => {
  if (!hasNativeCSSTransitions) {
    return;
  }

  test('a fresh start plays one track and commits its endpoint', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    const tag = await renderBoxAndStart();
    await wait(DURATION / 2);
    const startEvents = await takeTraceOf(tag);
    expect(summarize(startEvents)).toBe('Received > TrackStarted > Admitted');
    expect(startEvents[1].target).toBe('Opacity');
    expect(startEvents[1].endpointPolicy).toBe('ExecutorCommitsEndpoint');

    await wait(DURATION);
    expect(summarize(await takeTraceOf(tag))).toBe(
      'TrackEnded:true > Ended:Finished:None'
    );
  });

  test('an interrupting start replaces the active track once', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    const tag = await renderBoxAndStart();
    await wait(DURATION / 2);
    const firstGeneration = (await takeTraceOf(tag))[0].generation;

    await render(<Box opacity={0.6} />);
    await wait(DURATION / 4);
    const events = await takeTraceOf(tag);
    expect(summarize(events)).toBe(
      'Received > TrackEnded:false > Ended:Interrupted:None > TrackStarted > Admitted'
    );
    expect(events[1].generation).toBe(firstGeneration);
    expect(events[3].generation).not.toBe(firstGeneration);

    await wait(DURATION);
    expect(summarize(await takeTraceOf(tag))).toBe(
      'TrackEnded:true > Ended:Finished:None'
    );
  });

  test('a start time in the past plays only the remaining time', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    const tag = await renderBoxAndStart({
      transitionProperty: 'opacity',
      transitionDelay: -DURATION / 2,
    });
    await wait(DURATION);
    const events = await takeTraceOf(tag);
    expect(summarize(events)).toBe(
      'Received > TrackStarted > Admitted > TrackEnded:true > Ended:Finished:None'
    );
    const playedTime = events[3].monotonicTimeMs - events[2].monotonicTimeMs;
    expect(playedTime > DURATION * 0.25 && playedTime < DURATION * 0.75).toBe(
      true
    );
  });

  test('a run with a delay and no duration plays on the loop', async () => {
    const tag = await renderBoxAndStart({
      transitionProperty: 'opacity',
      transitionDuration: 0,
      transitionDelay: DURATION / 2,
    });
    const opacities = await readShownOpacities(tag, DURATION);
    expect(summarize(await takeTraceOf(tag))).toBe('');
    expect(opacities.some((opacity) => opacity > 0.99)).toBe(true);
    expect(
      opacities.filter((opacity) => opacity > 0.21 && opacity < 0.99).join()
    ).toBe('');
    expect(opacities[opacities.length - 1]).toBeWithinRange(0.19, 0.21);
    const box = getTestComponent(BOX_REF);
    expect(Number(await box.getAnimatedStyle('opacity'))).toBe(0.2);
  });

  test('removal from transitionProperty cancels the exact track', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    const tag = await renderBoxAndStart();
    await wait(DURATION / 4);
    await takeTrace();

    await render(
      <Box opacity={0.2} transition={{ transitionProperty: 'none' }} />
    );
    await wait(DURATION);
    expect(summarize(await takeTraceOf(tag))).toBe(
      'TrackEnded:false > Ended:Cancelled:None'
    );
  });

  test('removal of the view ends the command once', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    const tag = await renderBoxAndStart();
    await wait(DURATION / 4);
    await takeTrace();

    await render(<View />);
    await wait(DURATION * 1.5);
    expect(summarize(await takeTraceOf(tag))).toBe(
      'TrackEnded:false > Ended:Cancelled:None'
    );
  });

  test('a held track ends at its timeline end and stays active until its release', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    // A pseudo-selector change plays on the platform only for a property that already played there.
    await render(<FocusableInput opacity={1} />);
    await wait(50);
    await render(<FocusableInput opacity={0.9} />);
    await wait(DURATION * 1.5);
    await takeTrace();
    const tag = findNodeHandle(inputRef.current) ?? -1;

    inputRef.current?.focus();
    const hold = (
      await takeTraceUntil((events) =>
        events.some(
          (event) => event.tag === tag && event.event === 'TrackEnded'
        )
      )
    ).filter((event) => event.tag === tag);
    expect(summarize(hold)).toBe(
      'Received > TrackStarted > Admitted > TrackEnded:true'
    );
    expect(hold[1]?.endpointPolicy).toBe('HoldWithoutCommit');
    const clockOffset = await narrowClockOffset(tag);
    const endFaultIn = (events: TraceEvent[], endIndex: number) =>
      endFaultOf(
        events[endIndex],
        (events[0]?.originTimestampMs ?? NaN) + DURATION,
        clockOffset
      );
    expect(endFaultIn(hold, 3)).toBe('');

    plainInputRef.current?.focus();
    const release = (
      await takeTraceUntil((events) =>
        events.some(
          (event) =>
            event.tag === tag &&
            event.event === 'Ended' &&
            event.outcome === 'Finished'
        )
      )
    ).filter((event) => event.tag === tag);
    expect(summarize(release)).toBe(
      'Received > Ended:Interrupted:None > TrackStarted > Admitted > TrackEnded:true > Ended:Finished:None'
    );
    expect(release[1]?.generation).toBe(hold[0]?.generation);
    expect(release[2]?.endpointPolicy).toBe('ExecutorCommitsEndpoint');
    expect(endFaultIn(release, 4)).toBe('');
    expect(inputRef.current?.isFocused()).toBe(false);
    expect(plainInputRef.current?.isFocused()).toBe(true);
  });

  test('a clip of a focused input ends its focus and its held track, and the input shows its base opacity', async () => {
    if (!REMOVES_TRACKS_OUT_OF_WINDOW) {
      return;
    }
    await render(<ClippedInput opacity={1} />);
    await wait(50);
    await render(<ClippedInput opacity={0.9} />);
    await wait(DURATION * 1.5);
    await takeTrace();
    const tag = findNodeHandle(inputRef.current) ?? -1;

    inputRef.current?.focus();
    await wait(DURATION * 2);
    const hold = await takeTraceOf(tag);
    expect(summarize(hold)).toBe(
      'Received > TrackStarted > Admitted > TrackEnded:true'
    );
    expect(hold[1]?.endpointPolicy).toBe('HoldWithoutCommit');
    const held = await sample(tag, 'Opacity');
    expect(held.playbacks.length).toBe(1);
    expect(held.presentation[0]).toBeWithinRange(
      FOCUSED_OPACITY - 0.01,
      FOCUSED_OPACITY + 0.01
    );

    scrollRef.current?.scrollTo({ y: 1500, animated: false });
    await wait(DURATION / 4);
    expect(inputRef.current?.isFocused()).toBe(false);

    scrollRef.current?.scrollTo({ y: 0, animated: false });
    await wait(DURATION * 1.5);
    const released = await sample(tag, 'Opacity');
    expect(released.playbacks.length).toBe(0);
    expect(released.presentation[0]).toBeWithinRange(0.89, 0.91);
    const endsOfHold = (await takeTraceOf(tag)).filter(
      ({ event, generation }) =>
        event === 'Ended' && generation === hold[0]?.generation
    );
    expect(endsOfHold.length).toBe(1);
  });

  test('a run that the host rejects for an entering animation plays on the loop', async () => {
    if (!hasNativeLayoutRoute) {
      return;
    }
    const box = { entering: FADE_IN, transition: LONG_TRANSITION };
    await render(<Box {...box} opacity={1} />);
    await wait(50);
    await takeTrace();
    await render(<Box {...box} opacity={0.2} />);
    await expectRunContinuesOnLoop('Received > Ended:Rejected:OwnershipDenied');
  });

  test('a run that a layout animation interrupts continues on the loop', async () => {
    if (!hasNativeLayoutRoute) {
      return;
    }
    const box = { layout: FADING_MOVE, transition: LONG_TRANSITION };
    await render(<Box {...box} opacity={1} />);
    await wait(50);
    await takeTrace();
    await render(<Box {...box} opacity={0.2} />);
    await wait(LONG_DURATION / 8);
    await render(<Box {...box} opacity={0.2} marginLeft={100} />);
    await expectRunContinuesOnLoop(
      'Received > TrackStarted > Admitted > TrackEnded:false > Ended:Interrupted:None'
    );
  });

  test('the host rejects a run on a tag with no native view', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    await render(<NestedText opacity={1} />);
    await wait(50);
    await takeTrace();
    const tag = findNodeHandle(nestedTextRef.current) ?? -1;

    await render(<NestedText opacity={0.2} />);
    await wait(DURATION * 1.5);
    expect(summarize(await takeTraceOf(tag))).toBe(
      'Received > Ended:Rejected:TargetUnavailable'
    );
  });

  // Android ends an animator only at its last frame or when the executor stops it.
  if (!REMOVES_TRACKS_OUT_OF_WINDOW) {
    test('on Android, a run of a clipped view plays to its end and CSS keeps the committed value', async () => {
      const hasHost = await nativeAnimationHostExists();
      await render(<ClippedBox opacity={1} />);
      await wait(50);
      await takeTrace();
      await render(<ClippedBox opacity={0.2} />);
      const box = getTestComponent(BOX_REF);
      await wait(DURATION / 4);
      if (hasHost) {
        expect(
          (await sample(box.getTag(), 'Opacity')).presentation[0]
        ).toBeWithinRange(0.21, 0.99);
      }
      await takeTrace();

      scrollRef.current?.scrollTo({ y: 1500, animated: false });
      await wait(DURATION);
      if (hasHost) {
        expect(summarize(await takeTraceOf(box.getTag()))).toBe(
          'TrackEnded:true > Ended:Finished:None'
        );
      }
      expect(Number(await box.getAnimatedStyle('opacity'))).toBe(0.2);

      scrollRef.current?.scrollTo({ y: 0, animated: false });
      await wait(50);
      if (hasHost) {
        expect(
          (await sample(box.getTag(), 'Opacity')).presentation[0]
        ).toBeWithinRange(0.19, 0.21);
      }
    });
  } else {
    test('a run that the platform removes ends once and CSS keeps the committed value', async () => {
      const hasHost = await nativeAnimationHostExists();
      await render(<ClippedBox opacity={1} />);
      await wait(50);
      await takeTrace();
      await render(<ClippedBox opacity={0.2} />);
      const box = getTestComponent(BOX_REF);
      await wait(DURATION / 4);
      expect(Number(await box.getAnimatedStyle('opacity'))).toBe(0.2);
      if (hasHost) {
        expect(
          (await sample(box.getTag(), 'Opacity')).presentation[0]
        ).toBeWithinRange(0.21, 0.99);
      }
      await takeTrace();

      scrollRef.current?.scrollTo({ y: 1500, animated: false });
      await wait(DURATION / 4);
      if (hasHost) {
        expect(summarize(await takeTraceOf(box.getTag()))).toBe(
          'TrackEnded:false > Ended:Interrupted:PlatformRemoved'
        );
      }
      expect(Number(await box.getAnimatedStyle('opacity'))).toBe(0.2);

      await wait(DURATION);
      expect(Number(await box.getAnimatedStyle('opacity'))).toBe(0.2);
      if (hasHost) {
        expect(summarize(await takeTraceOf(box.getTag()))).toBe('');
      }

      scrollRef.current?.scrollTo({ y: 0, animated: false });
      await wait(50);
      if (hasHost) {
        expect(
          (await sample(box.getTag(), 'Opacity')).presentation[0]
        ).toBeWithinRange(0.19, 0.21);
      }
    });
  }

  test('a steps easing takes the route of the platform route table', async () => {
    await expectRouteOfTimingKind('steps', steps(4));
  });

  test('a linear() easing takes the route of the platform route table', async () => {
    await expectRouteOfTimingKind(
      'linear()',
      linear(0, [0.25, '50%', '50%'], 1)
    );
  });
});

describe('CSS transitions of a second surface on the shared native animation host', () => {
  if (!hasNativeCSSTransitions || !isSecondSurfaceAvailable()) {
    return;
  }

  const SURFACE_END_OUTCOMES = ['SurfaceDestroyed', 'Cancelled'];

  const SURFACE_STOP_CHANGES: Partial<SecondSurfaceStyle>[] = [
    { opacity: 0.2 },
    { backgroundColor: 'orange' },
  ];

  for (const change of SURFACE_STOP_CHANGES) {
    const property = Object.keys(change)[0];

    test(`a stop of the surface ends its running ${property} command once`, async () => {
      if (!(await nativeAnimationHostExists())) {
        return;
      }
      const surfaceId = await startSecondSurface(SecondSurfaceBox);
      let tag: number;
      try {
        await wait(50);
        await takeTrace();
        tag = getTestComponent(SECOND_SURFACE_BOX_REF).getTag();
        await commitSecondSurfaceStyle(change);
        await wait(DURATION / 4);
      } finally {
        await stopSecondSurface(surfaceId);
      }
      await wait(DURATION * 1.5);
      const ended = (await takeTraceOf(tag)).filter(
        ({ event }) => event === 'Ended'
      );
      console.log(
        `CSSNativeTransition surface stop of ${property}: ${summarize(ended)}`
      );
      expect(ended.length).toBe(1);
      expect(SURFACE_END_OUTCOMES.includes(ended[0]?.outcome ?? '')).toBe(true);
    });
  }

  test('a start at the stop of the surface gets one result', async () => {
    if (!(await nativeAnimationHostExists())) {
      return;
    }
    const surfaceId = await startSecondSurface(SecondSurfaceBox);
    let tag: number;
    try {
      await wait(50);
      await takeTrace();
      tag = getTestComponent(SECOND_SURFACE_BOX_REF).getTag();
      await commitSecondSurfaceStyle({ opacity: 0.2 });
    } finally {
      await stopSecondSurface(surfaceId);
    }
    await wait(DURATION * 1.5);
    const events = await takeTraceOf(tag);
    const ended = events.filter(({ event }) => event === 'Ended');
    console.log(
      `CSSNativeTransition start at a surface stop: ${summarize(events)}`
    );
    expect(events.filter(({ event }) => event === 'Received').length).toBe(1);
    expect(ended.length).toBe(1);
    expect(SURFACE_END_OUTCOMES.includes(ended[0]?.outcome ?? '')).toBe(true);
  });
});

const styles = StyleSheet.create({
  box: {
    width: 80,
    height: 80,
    backgroundColor: 'navy',
  },
  scroll: {
    height: 200,
  },
  scrollFiller: {
    height: 3000,
  },
});
