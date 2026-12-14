import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  SharedTransition,
  SharedTransitionBoundary,
  SlideInLeft,
} from 'react-native-reanimated';

import {
  advanceAnimationTimer,
  callTracker,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  getTrackerCallCount,
  mockAnimationTimer,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';

describe('Shared transition with animateContent', () => {
  test('plays the entering animation on each child of the target after the landing', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens showTarget={false} />);
    await waitForFrames();

    await render(<Screens showTarget />);
    await waitForFrames(3);
    await advanceAnimationTimer(MOVE_MS);
    await expectOpacity('target', 1);
    const start = await waitForSlideStart();

    await advanceAnimationTimer(SLIDE_MS / 2);
    await expectEventually(async () => {
      const first = await mountedProps('firstChild');
      const second = await mountedProps('secondChild');
      return (
        !!first &&
        !!second &&
        Math.abs(first.x - start / 2) < Math.abs(start) * 0.05 &&
        first.x === second.x &&
        Math.abs(first.opacity - CHILD_OPACITY) < 0.01
      );
    }).toBe(true);
    expect(await getTrackerCallCount(SLIDE_FINISHED)).toBeCalledUI(0);

    await advanceAnimationTimer(SLIDE_MS / 2);
    await expectEventually(async () => {
      const first = await mountedProps('firstChild');
      const second = await mountedProps('secondChild');
      return first?.x === 0 && second?.x === 0;
    }).toBe(true);
    await expectSlideCallbacks(2);
  });

  test('plays the own entering animation of a target child in place of the content one', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens showTarget={false} ownEntering />);
    await waitForFrames();

    await render(<Screens showTarget ownEntering />);
    await waitForFrames(3);
    await advanceAnimationTimer(MOVE_MS);
    await expectOpacity('target', 1);
    await waitForSlideStart();

    await advanceAnimationTimer(OWN_FADE_MS / 2);
    await expectEventually(async () => {
      const first = await mountedProps('firstChild');
      const second = await mountedProps('secondChild');
      return (
        !!first &&
        !!second &&
        first.x < -5 &&
        second.x === 0 &&
        second.opacity > 0.05 &&
        second.opacity < 0.95
      );
    }).toBe(true);

    await advanceAnimationTimer(SLIDE_MS);
    await expectEventually(() =>
      getTrackerCallCount(OWN_FADE_FINISHED)
    ).toBeCalledUI(1);
    await expectSlideCallbacks(1);
  });

  test('plays no entering animation after a run that does not land', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens showTarget={false} />);
    await waitForFrames();

    await render(<Screens showTarget />);
    await waitForFrames(3);
    await advanceAnimationTimer(MOVE_MS / 2);
    await expectEventually(async () => {
      const source = await mountedProps('source');
      return (
        !!source &&
        source.width > SOURCE_WIDTH + 5 &&
        source.width < TARGET_WIDTH - 5
      );
    }).toBe(true);

    await render(<Screens showTarget={false} />);
    await waitForFrames(3);
    await advanceAnimationTimer(MOVE_MS);
    await expectEventually(async () => {
      const source = await mountedProps('source');
      return !!source && Math.abs(source.width - SOURCE_WIDTH) < 0.5;
    }).toBe(true);

    await advanceAnimationTimer(SLIDE_MS);
    await expectOpacity('target', 0);
    await waitForFrames(3);
    await expectSlideCallbacks(0);
  });
});

const MOVE_MS = 1000;
const SLIDE_MS = 600;
const OWN_FADE_MS = 300;
const CHILD_OPACITY = 0.8;
const SOURCE_WIDTH = 60;
const TARGET_WIDTH = 150;

const SLIDE_FINISHED = 'animate-content-slide-finished';
const SLIDE_CANCELLED = 'animate-content-slide-cancelled';
const OWN_FADE_FINISHED = 'animate-content-own-fade-finished';

const slideIn = SlideInLeft.duration(SLIDE_MS)
  .easing(Easing.linear)
  .withCallback((finished) => {
    'worklet';
    callTracker(finished ? SLIDE_FINISHED : SLIDE_CANCELLED);
  });
const transition = SharedTransition.duration(MOVE_MS).animateContent({
  entering: slideIn,
});
const ownFade = FadeIn.duration(OWN_FADE_MS).withCallback((finished) => {
  'worklet';
  if (finished) {
    callTracker(OWN_FADE_FINISHED);
  }
});

function Screens({
  showTarget,
  ownEntering = false,
}: {
  showTarget: boolean;
  ownEntering?: boolean;
}) {
  const source = useTestRef('source');
  const target = useTestRef('target');
  const firstChild = useTestRef('firstChild');
  return (
    <View style={styles.container}>
      <SharedTransitionBoundary isActive={!showTarget}>
        <Animated.View
          ref={source}
          sharedTransitionTag="animateContent"
          sharedTransitionStyle={transition}
          style={styles.source}>
          <View collapsable={false} style={styles.child} />
        </Animated.View>
      </SharedTransitionBoundary>
      <SharedTransitionBoundary isActive={showTarget}>
        <Animated.View
          ref={target}
          sharedTransitionTag="animateContent"
          sharedTransitionStyle={transition}
          style={styles.target}>
          <View ref={firstChild} collapsable={false} style={styles.child} />
          {(showTarget || !ownEntering) && (
            <SecondChild entering={ownEntering ? ownFade : undefined} />
          )}
        </Animated.View>
      </SharedTransitionBoundary>
    </View>
  );
}

function SecondChild({ entering }: { entering?: typeof ownFade }) {
  const ref = useTestRef('secondChild');
  return (
    <Animated.View
      ref={ref}
      entering={entering}
      style={entering ? styles.ownEnteringChild : styles.child}
    />
  );
}

async function expectOpacity(name: string, opacity: number) {
  await expectEventually(async () => {
    const view = await mountedProps(name);
    return !!view && Math.abs(view.opacity - opacity) < 0.01;
  }).toBe(true);
}

function mountedProps(name: string) {
  return getTestComponent(name).getMountedViewProps();
}

async function waitForSlideStart() {
  let start = 0;
  await expectEventually(async () => {
    start = (await mountedProps('firstChild'))?.x ?? 0;
    return start < -5;
  }).toBe(true);
  return start;
}

async function expectSlideCallbacks(finished: number) {
  await expectEventually(() =>
    getTrackerCallCount(SLIDE_FINISHED)
  ).toBeCalledUI(finished);
  expect(await getTrackerCallCount(SLIDE_CANCELLED)).toBeCalledUI(0);
}

const styles = StyleSheet.create({
  container: { width: 300, height: 400 },
  source: { width: SOURCE_WIDTH, height: 60, backgroundColor: '#dd5522' },
  target: {
    position: 'absolute',
    top: 100,
    left: 60,
    width: TARGET_WIDTH,
    height: 150,
    backgroundColor: '#2277dd',
  },
  child: {
    width: 20,
    height: 15,
    opacity: CHILD_OPACITY,
    backgroundColor: '#ffffff',
  },
  ownEnteringChild: { width: 20, height: 15, backgroundColor: '#ffffff' },
});
