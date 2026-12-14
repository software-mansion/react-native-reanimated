import { useEffect, useState } from 'react';
import { Dimensions, Platform, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  Keyframe,
  PinwheelOut,
  SharedTransition,
  SharedTransitionBoundary,
  SlideOutLeft,
  withTiming,
} from 'react-native-reanimated';
import Screen from 'react-native-screens/src/fabric/ScreenNativeComponent';

import RuntimeTestObserver from '../../../ReJest/native/NativeRuntimeTestObserver';
import {
  advanceAnimationTimer,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  mockAnimationTimer,
  notify,
  render,
  test,
  useTestRef,
  waitForFrames,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';

const MOVE_MS = 1000;
const OWN_OPACITY = 0.8;
const OWN_X = 10;
const OWN_ANGLE = Math.PI / 6;
const PINWHEEL_ANGLE = 5;
const CHILD_HEIGHT = 15;

const IDENTITY = { scale: 1, angle: 0, x: 0, y: 0 };
const OWN = { scale: 1, angle: OWN_ANGLE, x: OWN_X, y: 0 };

const linearMove = () =>
  SharedTransition.duration(MOVE_MS).easing(Easing.linear);
const pinwheel = () =>
  linearMove().animateContent({ exiting: PinwheelOut.easing(Easing.linear) });

describe('Shared transition with animateContent({ exiting })', () => {
  const observedTest = RuntimeTestObserver ? test : test.skip;

  observedTest(
    'plays a preset exit inside the own transform and gives back the own style',
    async () => {
      await startMove(pinwheel(), { recolorEachFrame: true });

      await advanceAnimationTimer(MOVE_MS / 4);
      await expectChildOpacity(0.75);
      await advanceAnimationTimer(MOVE_MS / 4);
      await expectHalfPinwheel('exitChild', IDENTITY);
      await expectHalfPinwheel('exitTransformedChild', OWN);
      await advanceAnimationTimer(MOVE_MS);
      await expectOpacity('exitTarget', 1);
      await expectChildOpacity(1);
      await expectTransform('exitChild', IDENTITY);
      await expectTransform('exitTransformedChild', OWN);
    }
  );

  observedTest(
    'animates the children with a custom exit that ends early',
    async () => {
      const exiting = () => {
        'worklet';
        return {
          initialValues: { opacity: 1 },
          animations: {
            opacity: withTiming(0, {
              duration: MOVE_MS / 2,
              easing: Easing.linear,
            }),
          },
        };
      };
      await startMove(linearMove().animateContent({ exiting }));

      await advanceAnimationTimer(MOVE_MS / 4);
      await expectChildOpacity(0.5);
      await advanceAnimationTimer(MOVE_MS / 2);
      await expectChildOpacity(0);
    }
  );

  observedTest('plays the exit backwards in a reversed run', async () => {
    const transition = pinwheel();
    await startMove(transition);
    await advanceAnimationTimer(MOVE_MS / 2);
    await expectChildOpacity(0.5);

    await render(<Screens transition={transition} active="source" />);
    await waitForFrames(10);
    await advanceAnimationTimer(MOVE_MS / 2);
    await expectChildOpacity(0.75);
    await advanceAnimationTimer(MOVE_MS);
    await expectChildOpacity(1);
    await expectTransform('exitTransformedChild', OWN);
  });

  observedTest(
    'brings the children back at once in a reversed run after an early end',
    async () => {
      const earlyEnd = linearMove().animateContent({
        exiting: FadeOut.duration(MOVE_MS / 4).easing(Easing.linear),
      });
      await startMove(earlyEnd);
      await advanceAnimationTimer(MOVE_MS / 8);
      await expectChildOpacity(0.5);
      await advanceAnimationTimer((MOVE_MS * 5) / 8);
      await expectChildOpacity(0);

      await render(<Screens transition={earlyEnd} active="source" />);
      await waitForFrames(10);
      await advanceAnimationTimer(MOVE_MS / 2);
      await expectChildOpacity(0.5);
    }
  );

  observedTest(
    'fades the children out with no transform when only entering is set',
    async () => {
      await startMove(linearMove().animateContent({ entering: FadeIn }));

      await advanceAnimationTimer(MOVE_MS / 2);
      await expectChildOpacity(0.5);
      await expectTransform('exitChild', IDENTITY);
      await expectTransform('exitTransformedChild', OWN);
    }
  );

  observedTest('moves a sliding child by a translation only', async () => {
    await startMove(
      linearMove().animateContent({
        exiting: SlideOutLeft.easing(Easing.linear),
      })
    );
    const layoutX = (await sample(['exitChild']))[0]?.x;

    await advanceAnimationTimer(MOVE_MS / 2);
    const windowWidth = Dimensions.get('window').width;
    await expectChildOpacity(1);
    await expectTransform(
      'exitChild',
      { ...IDENTITY, x: -windowWidth / 2 },
      windowWidth * 0.1
    );
    expect((await sample(['exitChild']))[0]?.x).toBe(layoutX);
  });

  observedTest(
    'moves children with different origins to one origin of a shared table',
    async () => {
      await startMove(
        linearMove().animateContent({
          exiting: new Keyframe({
            from: { originY: 100 },
            to: { originY: 100 },
          }),
        })
      );

      await advanceAnimationTimer(MOVE_MS / 2);
      await expectTransform('exitChild', { ...IDENTITY, y: 100 });
      await expectTransform('exitTransformedChild', {
        ...OWN,
        y: 100 - CHILD_HEIGHT,
      });
    }
  );

  observedTest(
    'composes a change of the own transform during the run',
    async () => {
      const transition = pinwheel();
      await startMove(transition);

      await render(
        <Screens transition={transition} active="target" ownX={30} />
      );
      await advanceAnimationTimer(MOVE_MS / 2);
      await expectHalfPinwheel('exitTransformedChild', { ...OWN, x: 30 });
    }
  );

  observedTest(
    'gives back the own transform of a child that becomes a hidden endpoint',
    async () => {
      const transition = pinwheel();
      await startMove(transition, { taggedChild: true });
      await advanceAnimationTimer(MOVE_MS / 2);
      await expectHalfPinwheel('exitTaggedChild', IDENTITY);

      await render(
        <Screens
          transition={transition}
          active="target"
          taggedChild
          taggedPartner
        />
      );
      await waitForFrames(10);
      await render(
        <Screens
          transition={transition}
          active="source"
          taggedChild
          taggedPartner
        />
      );
      await waitForFrames(10);
      await advanceAnimationTimer(MOVE_MS * 2);
      await expectOpacity('exitTaggedChild', OWN_OPACITY);
      await expectTransform('exitTaggedChild', IDENTITY);
    }
  );

  observedTest(
    'keeps the running exit when the run continues from a new source',
    async () => {
      const transition = pinwheel();
      const fade = linearMove().animateContent();
      await startMove(transition, { targetTransition: fade });
      await advanceAnimationTimer(MOVE_MS / 2);
      await expectHalfPinwheel('exitChild', IDENTITY);

      await render(
        <Screens
          transition={transition}
          targetTransition={fade}
          active="third"
        />
      );
      await waitForFrames(10);
      await advanceAnimationTimer(MOVE_MS / 4);
      await expectEventually(async () => {
        const transform = await observeTransform('exitChild');
        return !!transform && transform.scale > 0.1 && transform.scale < 0.4;
      }).toBe(true);
    }
  );

  observedTest(
    'drives the exit of a custom transition with the clock of the builder',
    async () => {
      const custom = SharedTransition.custom((values) => {
        'worklet';
        const config = { duration: MOVE_MS * 2, easing: Easing.linear };
        return {
          originX: withTiming(values.targetOriginX, config),
          originY: withTiming(values.targetOriginY, config),
          width: withTiming(values.targetWidth, config),
          height: withTiming(values.targetHeight, config),
        };
      })
        .duration(MOVE_MS)
        .easing(Easing.linear)
        .animateContent({ exiting: PinwheelOut.easing(Easing.linear) });
      await startMove(custom);

      await advanceAnimationTimer(MOVE_MS / 2);
      await expectChildOpacity(0.5);
    }
  );
});

describe('Shared transition exit during Screen progress', () => {
  const progressTest =
    Platform.OS === 'ios' && RuntimeTestObserver ? test : test.skip;

  progressTest.each([['end'], ['cancel']] as const)(
    'plays the exit with the progress of the screen on ${0}',
    async ([outcome]) => {
      await render(
        <ProgressScreens
          transition={SharedTransition.duration(1200).animateContent({
            exiting: PinwheelOut.easing(Easing.linear),
          })}
        />
      );
      await waitForNotification('exit-source-appeared');
      await waitForNotification('exit-target-appeared');
      await waitForNotification('exit-source-progress-ready');
      await waitForNotification('exit-target-progress-ready');
      await waitForFrames(3);
      const sourceScreen = getTestComponent('exitSourceScreen').getTag();
      const targetScreen = getTestComponent('exitTargetScreen').getTag();
      await expectOpacity('exitProgressChild', OWN_OPACITY);

      await RuntimeTestObserver!.emitScreenTransitionProgress(
        targetScreen,
        0,
        false,
        false
      );
      await RuntimeTestObserver!.emitScreenTransitionProgress(
        targetScreen,
        0.25,
        false,
        false
      );
      await expectOpacity('exitProgressChild', OWN_OPACITY * 0.75);
      await RuntimeTestObserver!.emitScreenTransitionProgress(
        targetScreen,
        0.75,
        false,
        false
      );
      await expectOpacity('exitProgressChild', OWN_OPACITY * 0.25);

      if (outcome === 'end') {
        await RuntimeTestObserver!.emitScreenTransitionProgress(
          targetScreen,
          1,
          false,
          false
        );
        await expectOpacity('exitProgressTarget', 1);
      } else {
        await RuntimeTestObserver!.emitScreenGestureCancel(sourceScreen);
        await expectOpacity('exitProgressSource', 1);
        await expectOpacity('exitProgressChild', OWN_OPACITY);
        await expectTransform('exitProgressChild', OWN);
      }
    }
  );
});

type ScreensProps = {
  transition: SharedTransition;
  targetTransition?: SharedTransition;
  active: 'source' | 'target' | 'third';
  ownX?: number;
  recolorEachFrame?: boolean;
  taggedChild?: boolean;
  taggedPartner?: boolean;
};

async function startMove(
  transition: SharedTransition,
  props: Partial<ScreensProps> = {}
) {
  await mockAnimationTimer({ autoAdvance: false });
  await render(<Screens transition={transition} active="source" {...props} />);
  const source = getTestComponent('exitSource').getTag();
  let home: number | null = null;
  await expectEventually(async () => {
    home = await RuntimeTestObserver!.observeParent(source);
    return home !== null;
  }).toBe(true);
  await render(<Screens transition={transition} active="target" {...props} />);
  await expectEventually(
    async () => (await RuntimeTestObserver!.observeParent(source)) !== home
  ).toBe(true);
  // The pull moves the carrier, and a later flush starts its animation. Nothing on screen shows that start while the
  // clock is frozen.
  await waitForFrames(10);
}

function Screens({
  transition,
  targetTransition = transition,
  active,
  ownX = OWN_X,
  recolorEachFrame = false,
  taggedChild = false,
  taggedPartner = false,
}: ScreensProps) {
  const source = useTestRef('exitSource');
  const target = useTestRef('exitTarget');
  const child = useTestRef('exitChild');
  const transformedChild = useTestRef('exitTransformedChild');
  const color = useColorOfEachFrame(recolorEachFrame);
  return (
    <View style={styles.container}>
      <SharedTransitionBoundary isActive={active === 'source'}>
        <Animated.View
          ref={source}
          sharedTransitionTag="animateContentExit"
          sharedTransitionStyle={transition}
          style={styles.source}>
          <View ref={child} collapsable={false} style={styles.child} />
          <View
            ref={transformedChild}
            collapsable={false}
            style={[
              styles.transformedChild,
              {
                backgroundColor: color,
                transform: [
                  { translateX: ownX },
                  { rotate: `${OWN_ANGLE}rad` },
                ],
              },
            ]}
          />
          {taggedChild && <TaggedChild />}
        </Animated.View>
      </SharedTransitionBoundary>
      <SharedTransitionBoundary isActive={active === 'target'}>
        <Animated.View
          ref={target}
          sharedTransitionTag="animateContentExit"
          sharedTransitionStyle={targetTransition}
          style={styles.target}>
          <View collapsable={false} style={styles.child} />
        </Animated.View>
        {taggedPartner && (
          <Animated.View
            sharedTransitionTag="exitTaggedChild"
            style={styles.third}
          />
        )}
      </SharedTransitionBoundary>
      <SharedTransitionBoundary isActive={active === 'third'}>
        <Animated.View
          sharedTransitionTag="animateContentExit"
          sharedTransitionStyle={targetTransition}
          style={styles.third}
        />
      </SharedTransitionBoundary>
    </View>
  );
}

function TaggedChild() {
  const ref = useTestRef('exitTaggedChild');
  return (
    <Animated.View
      ref={ref}
      sharedTransitionTag="exitTaggedChild"
      style={styles.child}
    />
  );
}

function useColorOfEachFrame(enabled: boolean) {
  const [color, setColor] = useState('#ffffff');
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let frame = requestAnimationFrame(function recolor() {
      setColor((current) => (current === '#ffffff' ? '#fffffe' : '#ffffff'));
      frame = requestAnimationFrame(recolor);
    });
    return () => cancelAnimationFrame(frame);
  }, [enabled]);
  return color;
}

function ProgressScreens({ transition }: { transition: SharedTransition }) {
  const sourceScreen = useTestRef('exitSourceScreen');
  const targetScreen = useTestRef('exitTargetScreen');
  const source = useTestRef('exitProgressSource');
  const target = useTestRef('exitProgressTarget');
  const child = useTestRef('exitProgressChild');
  return (
    <View style={styles.container}>
      <Screen
        ref={targetScreen}
        activityState={2}
        style={styles.screen}
        onAppear={() => notify('exit-target-appeared')}
        onTransitionProgress={({ nativeEvent }) => {
          if (nativeEvent.progress === 1 && !nativeEvent.closing)
            notify('exit-target-progress-ready');
        }}>
        <SharedTransitionBoundary isActive={false}>
          <Animated.View
            ref={target}
            sharedTransitionTag="exit-progress"
            sharedTransitionStyle={transition}
            style={styles.target}>
            <View collapsable={false} style={styles.child} />
          </Animated.View>
        </SharedTransitionBoundary>
      </Screen>
      <Screen
        ref={sourceScreen}
        activityState={2}
        style={styles.screen}
        onAppear={() => notify('exit-source-appeared')}
        onTransitionProgress={({ nativeEvent }) => {
          if (nativeEvent.progress === 1 && !nativeEvent.closing)
            notify('exit-source-progress-ready');
        }}>
        <SharedTransitionBoundary isActive>
          <Animated.View
            ref={source}
            sharedTransitionTag="exit-progress"
            sharedTransitionStyle={transition}
            style={styles.source}>
            <View
              ref={child}
              collapsable={false}
              style={[styles.child, styles.ownTransform]}
            />
          </Animated.View>
        </SharedTransitionBoundary>
      </Screen>
    </View>
  );
}

async function expectChildOpacity(exitOpacity: number) {
  await expectOpacity('exitChild', OWN_OPACITY * exitOpacity);
  await expectOpacity('exitTransformedChild', exitOpacity);
}

async function expectOpacity(name: string, opacity: number) {
  await expectEventually(async () => {
    const [view] = await sample([name]);
    return !!view && Math.abs(view.opacity - opacity) < 0.02;
  }).toBe(true);
}

type Transform2D = { scale: number; angle: number; x: number; y: number };

// The progress of the exit comes from the scale, so that a frame more or less
// does not fail the check of the rotation.
async function expectHalfPinwheel(name: string, own: Transform2D) {
  await expectEventually(async () => {
    const transform = await observeTransform(name);
    if (!transform) {
      return false;
    }
    const progress = 1 - transform.scale;
    return (
      Math.abs(progress - 0.5) < 0.05 &&
      isNear(transform, {
        ...own,
        scale: transform.scale,
        angle: own.angle + PINWHEEL_ANGLE * progress,
      })
    );
  }).toBe(true);
}

async function expectTransform(
  name: string,
  expected: Transform2D,
  translationTolerance = 1
) {
  await expectEventually(async () => {
    const transform = await observeTransform(name);
    return !!transform && isNear(transform, expected, translationTolerance);
  }).toBe(true);
}

async function observeTransform(name: string): Promise<Transform2D | null> {
  const observation = await getTestComponent(name).getTransformObservation();
  if (!observation) {
    return null;
  }
  const [a, b] = observation.matrix;
  return {
    scale: Math.hypot(a, b),
    angle: Math.atan2(b, a),
    x: observation.matrix[12],
    y: observation.matrix[13],
  };
}

function isNear(
  actual: Transform2D,
  expected: Transform2D,
  translationTolerance = 1
) {
  const angleDelta = actual.angle - expected.angle;
  return (
    Math.abs(actual.scale - expected.scale) < 0.03 &&
    Math.abs(Math.atan2(Math.sin(angleDelta), Math.cos(angleDelta))) < 0.06 &&
    Math.abs(actual.x - expected.x) < translationTolerance &&
    Math.abs(actual.y - expected.y) < translationTolerance
  );
}

function sample(names: string[]) {
  const tags = names.map((name) => getTestComponent(name).getTag());
  return runOnUIBlocking(() => {
    'worklet';
    return tags.map((tag) => global._obtainMountedViewProps(tag, true));
  });
}

const styles = StyleSheet.create({
  container: { width: 300, height: 400 },
  screen: { position: 'absolute', left: 0, top: 0, width: 300, height: 400 },
  source: { width: 60, height: 60, backgroundColor: '#dd5522' },
  target: {
    position: 'absolute',
    top: 100,
    left: 60,
    width: 150,
    height: 150,
    backgroundColor: '#2277dd',
  },
  third: {
    position: 'absolute',
    top: 260,
    left: 0,
    width: 120,
    height: 120,
    backgroundColor: '#22aa55',
  },
  child: {
    width: 20,
    height: CHILD_HEIGHT,
    opacity: OWN_OPACITY,
    backgroundColor: '#ffffff',
  },
  transformedChild: { width: 20, height: CHILD_HEIGHT },
  ownTransform: {
    transform: [{ translateX: OWN_X }, { rotate: `${OWN_ANGLE}rad` }],
  },
});
