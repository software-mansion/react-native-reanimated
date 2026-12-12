import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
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
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';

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

  test.each([
    { name: 'FadeIn', fade: fadeTransition, endFactor: 1 },
    { name: 'a fade to 0.5', fade: halfFadeTransition, endFactor: 0.5 },
  ])(
    'multiplies the opacity of the child with ${name} and gives it back at the end',
    async ({ fade, endFactor }) => {
      await landWithFadingChild({ fade });

      const opacities: number[] = [];
      for (let step = 1; step < FADE_STEPS; step++) {
        await advanceAnimationTimer(FADE_MS / FADE_STEPS);
        opacities.push(await childOpacity());
      }
      const middle = (OWN_OPACITY * endFactor) / 2;
      expect(opacities[FADE_STEPS / 2 - 1]).toBeWithinRange(
        middle - 0.05,
        middle + 0.05
      );
      expect(Math.max(...opacities)).toBeWithinRange(
        0,
        OWN_OPACITY * endFactor + 0.01
      );
      await advanceAnimationTimer(FADE_MS / FADE_STEPS);
      await expectOpacity('fadingChild', OWN_OPACITY);
    }
  );

  test('uses an opacity that React gives the child during the fade', async () => {
    await landWithFadingChild({ fade: fadeTransition });
    await advanceAnimationTimer(FADE_MS / 2);
    await render(
      <FadingChildScreens
        showTarget
        fade={fadeTransition}
        childOpacity={NEW_OPACITY}
      />
    );
    await waitForFrames(3);

    await advanceAnimationTimer(FADE_MS / 4);
    expect(await childOpacity()).toBeWithinRange(
      NEW_OPACITY * 0.75 - 0.05,
      NEW_OPACITY * 0.75 + 0.05
    );
    await advanceAnimationTimer(FADE_MS / 4);
    await expectOpacity('fadingChild', NEW_OPACITY);
  });

  test('keeps the fade and the opacity rule when a layout animation replaces the fade', async () => {
    await landWithFadingChild({ fade: fadeTransition });
    await advanceAnimationTimer(FADE_MS / 2);
    await render(<FadingChildScreens showTarget fade={fadeTransition} wide />);
    await waitForFrames(3);
    expect(await childOpacity()).toBeWithinRange(
      OWN_OPACITY / 2 - 0.05,
      OWN_OPACITY / 2 + 0.05
    );

    await render(
      <FadingChildScreens
        showTarget
        fade={fadeTransition}
        wide
        childOpacity={NEW_OPACITY}
      />
    );
    await waitForFrames(3);
    await advanceAnimationTimer(FADE_MS / 4);
    expect(await childOpacity()).toBeWithinRange(
      NEW_OPACITY * 0.75 - 0.05,
      NEW_OPACITY * 0.75 + 0.05
    );
    await advanceAnimationTimer(FADE_MS);
    await expectOpacity('fadingChild', NEW_OPACITY);
  });

  test('keeps a transparent child hidden during the fade', async () => {
    await landWithFadingChild({ fade: fadeTransition, childOpacity: 0 });
    await advanceAnimationTimer(FADE_MS / 2);
    await expectOpacity('fadingChild', 0);
    await advanceAnimationTimer(FADE_MS);
    await expectOpacity('fadingChild', 0);
  });

  test('keeps the current opacity when the child starts to exit during the fade', async () => {
    await landWithFadingChild({ fade: fadeTransition, exiting: linearExit });
    const tag = getTestComponent('fadingChild').getTag();
    const readOpacity = () =>
      runOnUIBlocking(() => {
        'worklet';
        return global._obtainMountedViewProps(tag, false)?.opacity;
      });
    await advanceAnimationTimer(FADE_MS / 2);
    await expectOpacity('fadingChild', OWN_OPACITY / 2);
    await render(
      <FadingChildScreens showTarget fade={fadeTransition} removeChild />
    );
    await waitForFrames(3);
    expect(await readOpacity()).toBeWithinRange(
      OWN_OPACITY / 2 - 0.01,
      OWN_OPACITY / 2 + 0.01
    );
    await advanceAnimationTimer(FADE_MS / 2);
    expect(await readOpacity()).toBeWithinRange(
      OWN_OPACITY / 4 - 0.01,
      OWN_OPACITY / 4 + 0.01
    );
    await advanceAnimationTimer(FADE_MS);
    await expectEventually(
      async () => (await readOpacity()) === undefined
    ).toBe(true);
  });

  test('does not multiply the opacity of the own entering animation of a child', async () => {
    await landWithFadingChild({ fade: fadeTransition, ownEntering: true });

    await advanceAnimationTimer((FADE_MS * 3) / 4);
    await expectEventually(async () => {
      const opacity = await childOpacity();
      return Math.abs(opacity - 0.75) < 0.05;
    }).toBe(true);
  });
});

const MOVE_MS = 1000;
const SLIDE_MS = 600;
const OWN_FADE_MS = 300;
const CHILD_OPACITY = 0.8;
const SOURCE_WIDTH = 60;
const TARGET_WIDTH = 150;
const FADE_MS = 400;
const FADE_STEPS = 8;
const OWN_OPACITY = 0.4;
const NEW_OPACITY = 0.8;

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
const linearFade = FadeIn.duration(FADE_MS).easing(Easing.linear);
const linearExit = FadeOut.duration(FADE_MS).easing(Easing.linear);
const fadeTransition = SharedTransition.duration(MOVE_MS).animateContent({
  entering: linearFade,
});
const halfFadeTransition = SharedTransition.duration(MOVE_MS).animateContent({
  entering: FadeIn.duration(FADE_MS)
    .easing(Easing.linear)
    .withTargetValues({ opacity: 0.5 }),
});
const childLayout = LinearTransition.duration(FADE_MS).easing(Easing.linear);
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

type FadingChildProps = {
  fade: SharedTransition;
  exiting?: typeof linearExit;
  ownEntering?: boolean;
  childOpacity?: number;
  wide?: boolean;
};

function FadingChildScreens({
  showTarget,
  fade,
  removeChild = false,
  ...childProps
}: FadingChildProps & { showTarget: boolean; removeChild?: boolean }) {
  const target = useTestRef('target');
  return (
    <View style={styles.container}>
      <SharedTransitionBoundary isActive={!showTarget}>
        <Animated.View
          sharedTransitionTag="animateContentOpacity"
          sharedTransitionStyle={fade}
          style={styles.source}
        />
      </SharedTransitionBoundary>
      <SharedTransitionBoundary isActive={showTarget}>
        <Animated.View
          ref={target}
          sharedTransitionTag="animateContentOpacity"
          sharedTransitionStyle={fade}
          style={styles.target}>
          {showTarget && !removeChild && <FadingChild {...childProps} />}
        </Animated.View>
      </SharedTransitionBoundary>
    </View>
  );
}

function FadingChild({
  ownEntering = false,
  exiting,
  childOpacity = OWN_OPACITY,
  wide = false,
}: Omit<FadingChildProps, 'fade'>) {
  const ref = useTestRef('fadingChild');
  return (
    <Animated.View
      ref={ref}
      entering={ownEntering ? linearFade : undefined}
      exiting={exiting}
      layout={childLayout}
      style={[
        styles.fadingChild,
        { opacity: childOpacity, width: wide ? 40 : 20 },
      ]}
    />
  );
}

async function landWithFadingChild(props: FadingChildProps) {
  await mockAnimationTimer({ autoAdvance: false });
  await render(<FadingChildScreens showTarget={false} {...props} />);
  await waitForFrames();

  await render(<FadingChildScreens showTarget {...props} />);
  await waitForFrames(3);
  await advanceAnimationTimer(MOVE_MS);
  await expectOpacity('target', 1);
  await waitForFrames(5);
}

async function childOpacity() {
  return (await mountedProps('fadingChild'))?.opacity ?? Number.NaN;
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
  fadingChild: { height: 15, backgroundColor: '#ffffff' },
});
