import type { ComponentRef } from 'react';
import { createRef } from 'react';
import {
  PixelRatio,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import type { ViewStyle } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Animated, {
  Easing,
  getDynamicFeatureFlag,
  makeMutable,
  SharedTransition,
  SharedTransitionBoundary,
  SharedTransitionType,
  setDynamicFeatureFlag,
  useAnimatedStyle,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { AffineMatrixFlat } from 'react-native-reanimated/src/animation/transformationMatrix/matrixUtils';
import {
  interpolateMatrix,
  prepareMatrixInterpolation,
} from 'react-native-reanimated/src/animation/transformationMatrix/matrixUtils';

import RuntimeTestObserver from '../../../ReJest/native/NativeRuntimeTestObserver';
import RuntimeTestContentOriginView from '../../../ReJest/RuntimeTestContentOriginViewNativeComponent';
import {
  advanceAnimationTimer,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  mockAnimationTimer,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';

const iosTest = Platform.OS === 'ios' ? test : test.skip;
const androidTest = Platform.OS === 'android' ? test : test.skip;

describe('Shared transition live target geometry', () => {
  // With synchronous UI props, the parents of the target move without a commit.
  test.each([[false], [true]] as const)(
    'samples ancestor motion without starting a new clock, tracking=${0}',
    async ([tracking]) => {
      const flag = 'TRACK_SYNCHRONOUS_PROPS_IN_LAYOUT_ANIMATIONS';
      const previous = getDynamicFeatureFlag(flag);
      setDynamicFeatureFlag(flag, tracking);
      try {
        const state = counters();
        const offset = makeMutable(0);
        const transition = countedTransition(1200, state);
        await mockAnimationTimer({ autoAdvance: false });
        await render(<Screens active={false} {...{ transition, offset }} />);
        await waitForFrames();
        const stop = await recordStarts(state);
        try {
          await render(<Screens active {...{ transition, offset }} />);
          await waitForFrames(3);
          expect(state.value.starts).toBe(1);
          await advanceAnimationTimer(300);
          offset.value = 100;
          await waitForFrames(3);
          await expectTranslation(25);
          expect((await props('source'))?.width).toBe(45, ComparisonMode.PIXEL);
          await advanceAnimationTimer(300);
          offset.value = 200;
          await waitForFrames(3);
          await expectTranslation(100);
          expect((await props('source'))?.width).toBe(60, ComparisonMode.PIXEL);
          expect(state.value.success).toBe(0);
          await advanceAnimationTimer(600);
          await expectEventually(() => state.value.success).toBe(1);
          await expectEndpoint();
          await advanceAnimationTimer(1200);
          expect(state.value.starts).toBe(1);
          expect(state.value.success).toBe(1);
          expect(state.value.failure).toBe(0);
        } finally {
          await stop();
        }
      } finally {
        setDynamicFeatureFlag(flag, previous);
      }
    }
  );

  test('keeps completed child props while its target ancestor moves', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const transition = countedTransition(600, state);
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens active={false} nested {...{ transition, offset }} />);
    await waitForFrames();
    const stop = await recordStarts(state);
    try {
      await render(<Screens active nested {...{ transition, offset }} />);
      await waitForFrames(3);
      await advanceAnimationTimer(600);
      await expectChildEnd();
      const baseline = await translation();
      for (const value of [100, 200]) {
        offset.value = value;
        await waitForFrames(3);
        await expectTranslation(baseline + value);
        await expectChildEnd();
        await waitForFrames(3);
        await expectTranslation(baseline + value);
        await expectChildEnd();
        expect((await props('targetOuter'))?.opacity).toBe(0);
      }
      expect(state.value.starts).toBe(2);
      expect(state.value.success).toBe(0);
      expect(state.value.failure).toBe(0);
      await advanceAnimationTimer(1800);
      await expectEndpoint();
      await expectEventually(() => state.value.success).toBe(1);
      expect(state.value.failure).toBe(0);
      expect(state.value.starts).toBe(2);
    } finally {
      await stop();
    }
  });

  test('lands when its completion callback moves the target ancestor', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const completed = completionCounter(state);
    const transition = SharedTransition.duration(600)
      .easing(Easing.linear)
      .withCallback((finished) => {
        'worklet';
        completed(finished);
        if (finished) offset.value = 200;
      });
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens active={false} {...{ transition, offset }} />);
    await waitForFrames();
    const stop = await recordStarts(state);
    try {
      await render(<Screens active {...{ transition, offset }} />);
      await waitForFrames(3);
      await advanceAnimationTimer(600);
      await expectEventually(() => state.value.success).toBe(1);
      await expectEndpoint();
      if (RuntimeTestObserver) {
        await expectEventually(
          async () =>
            (await getTestComponent('targetMotion').getTransformObservation())
              ?.translateX
        ).toBe(200, ComparisonMode.PIXEL);
      }
      expect((await props('source'))?.opacity).toBe(0);
      await advanceAnimationTimer(600);
      expect(state.value.starts).toBe(1);
      expect(state.value.failure).toBe(0);
      expect(state.value.success).toBe(1);
    } finally {
      await stop();
    }
  });

  test('replaces built-in, custom, and progress clocks on one mounted pair', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const builtin = countedTransition(1200, state);
    const custom = SharedTransition.custom((values) => {
      'worklet';
      return {
        width: withTiming(values.targetWidth, {
          duration: 5000,
          easing: Easing.linear,
        }),
        borderRadius: withTiming(20, { duration: 5000 }),
      };
    }).withCallback(completionCounter(state));
    const progress = countedTransition(1200, state).defaultTransitionType(
      SharedTransitionType.PROGRESS_ANIMATION
    );
    const final = countedTransition(600, state);
    await mockAnimationTimer({ autoAdvance: false });
    await render(
      <Screens active={false} transition={builtin} offset={offset} />
    );
    await waitForFrames();
    const sourceTag = getTestComponent('source').getTag();
    const stop = await recordStarts(state);
    try {
      await render(<Screens active transition={builtin} offset={offset} />);
      await waitForFrames(3);
      const targetTag = getTestComponent('target').getTag();
      await advanceAnimationTimer(300);
      expect((await props('source'))?.width).toBe(45, ComparisonMode.PIXEL);
      for (const [index, transition, targetWidth, fraction] of [
        [1, custom, 120, 300 / 5000],
        [2, progress, 150, 300 / 1200],
      ] as const) {
        const width = (await props('source'))?.width ?? NaN;
        await render(
          <Screens active {...{ transition, offset, targetWidth }} />
        );
        await waitForFrames(3);
        expect(state.value.starts).toBe(index + 1);
        expect(state.value.failure).toBe(0);
        expect(state.value.success).toBe(0);
        await advanceAnimationTimer(300);
        const expectedWidth = width + (targetWidth - width) * fraction;
        expect((await props('source'))?.width).toBeWithinRange(
          expectedWidth - 1,
          expectedWidth + 1
        );
      }
      await render(
        <Screens active transition={final} offset={offset} targetWidth={180} />
      );
      await waitForFrames(3);
      expect(state.value.starts).toBe(4);
      expect(state.value.failure).toBe(0);
      expect(state.value.success).toBe(0);
      await advanceAnimationTimer(600);
      await expectEventually(() => state.value.success).toBe(1);
      await expectEndpoint(180);
      await expectEventually(async () => (await props('source'))?.opacity).toBe(
        0
      );
      expect(getTestComponent('source').getTag()).toBe(sourceTag);
      expect(getTestComponent('target').getTag()).toBe(targetTag);
      await advanceAnimationTimer(5000);
      expect(state.value.starts).toBe(4);
      expect(state.value.failure).toBe(0);
      expect(state.value.success).toBe(1);
    } finally {
      await stop();
    }
  });

  test('keeps its clock and its frame when the layout of the target changes', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const transition = countedTransition(1200, state);
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens active={false} {...{ transition, offset }} />);
    await waitForFrames();
    const stop = await recordStarts(state);
    try {
      await render(<Screens active {...{ transition, offset }} />);
      await waitForFrames(3);
      await advanceAnimationTimer(300);
      expect((await props('source'))?.width).toBe(45, ComparisonMode.PIXEL);
      await render(
        <Screens active targetWidth={150} {...{ transition, offset }} />
      );
      await waitForFrames(3);
      expect((await props('source'))?.width).toBe(45, ComparisonMode.PIXEL);
      await advanceAnimationTimer(600);
      expect((await props('source'))?.width).toBe(115, ComparisonMode.PIXEL);
      await advanceAnimationTimer(300);
      await expectEventually(() => state.value.success).toBe(1);
      await expectEndpoint(150);
      expect(state.value.starts).toBe(1);
      expect(state.value.failure).toBe(0);
    } finally {
      await stop();
    }
  });

  test('starts a new move when the transform of the target changes with its layout', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const transition = countedTransition(1200, state);
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens active={false} {...{ transition, offset }} />);
    await waitForFrames();
    const stop = await recordStarts(state);
    try {
      await render(<Screens active {...{ transition, offset }} />);
      await waitForFrames(3);
      await advanceAnimationTimer(300);
      await render(
        <Screens
          active
          targetWidth={150}
          targetRotation="30deg"
          {...{ transition, offset }}
        />
      );
      await waitForFrames(3);
      expect(state.value.starts).toBe(2);
      await advanceAnimationTimer(1200);
      await expectEventually(() => state.value.success).toBe(1);
      expect(state.value.failure).toBe(0);
    } finally {
      await stop();
    }
  });

  test('keeps the config of its source when a late commit moves the target', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const transition = countedTransition(1200, state);
    const targetTransition = SharedTransition.duration(300).easing(
      Easing.linear
    );
    const screens = { transition, targetTransition, offset };
    await mockAnimationTimer({ autoAdvance: false });
    await render(<Screens active={false} {...screens} />);
    await waitForFrames();
    const stop = await recordStarts(state);
    try {
      await render(<Screens active {...screens} />);
      await waitForFrames(3);
      await advanceAnimationTimer(1020);
      await render(<Screens active targetWidth={150} {...screens} />);
      await waitForFrames(3);
      expect(state.value.starts).toBe(2);
      await advanceAnimationTimer(600);
      expect(state.value.success).toBe(0);
      await advanceAnimationTimer(600);
      await expectEventually(() => state.value.success).toBe(1);
      expect(state.value.failure).toBe(0);
      await expectEndpoint(150);
    } finally {
      await stop();
    }
  });

  test('keeps a delayed carrier at its start while the target moves', async () => {
    const state = counters();
    const offset = makeMutable(0);
    const transition = SharedTransition.duration(600)
      .delay(500)
      .easing(Easing.linear)
      .withCallback(completionCounter(state));
    await mockAnimationTimer({ autoAdvance: false });
    await render(
      <Screens active={false} sameGeometry {...{ transition, offset }} />
    );
    await waitForFrames();
    await render(<Screens active sameGeometry {...{ transition, offset }} />);
    await waitForFrames(3);
    offset.value = 100;
    await waitForFrames(3);
    await expectTranslation(0);
    await advanceAnimationTimer(400);
    await expectTranslation(0);
    // The delayed animations start in the first frame after the delay.
    await advanceAnimationTimer(100);
    await advanceAnimationTimer(300);
    await expectTranslation(50);
    expect(state.value.success).toBe(0);
    await advanceAnimationTimer(300);
    await expectEventually(() => state.value.success).toBe(1);
    await expectEndpoint(30);
  });

  // A bottom sheet library can move its sheet with a native view between the React views.
  iosTest('follows a target that a native parent moves', async () => {
    const state = counters();
    const transition = countedTransition(1200, state);
    await mockAnimationTimer({ autoAdvance: false });
    await render(
      <NativeParentScreens active={false} transition={transition} />
    );
    await waitForFrames();
    const holder = getTestComponent('nativeHolder').getTag();
    const source = await geometryOf('source');
    const layoutTarget = await geometryOf('target');
    const target = (y: number) => ({ ...layoutTarget, y: layoutTarget.y + y });
    await RuntimeTestObserver!.translateNativeParent(holder, 200, 200);
    await waitForFrames();
    expect((await geometryOf('target')).y).toBe(
      target(200).y,
      ComparisonMode.PIXEL
    );
    await render(<NativeParentScreens active transition={transition} />);
    await waitForFrames(3);
    await advanceAnimationTimer(600);
    await expectCarrierBetween(source, target(200), 0.5);
    await RuntimeTestObserver!.translateNativeParent(holder, 300, 100);
    await waitForFrames(3);
    await advanceAnimationTimer(300);
    await expectCarrierBetween(source, target(100), 0.75);
    await RuntimeTestObserver!.translateNativeParent(holder, 100, 100);
    await advanceAnimationTimer(600);
    await expectEventually(() => state.value.success).toBe(1);
    expect(state.value.failure).toBe(0);
    expect((await geometryOf('target')).y).toBe(
      target(100).y,
      ComparisonMode.PIXEL
    );
  });

  androidTest(
    'follows the top padding that Android adds to the scroll content',
    async () => {
      const state = counters();
      const transition = countedTransition(1200, state);
      await mockAnimationTimer({ autoAdvance: false });
      await render(<ScrollScreens active={false} transition={transition} />);
      await waitForFrames();
      const source = await geometryOf('source');
      await render(<ScrollScreens active transition={transition} />);
      await waitForFrames(3);
      const target = await geometryOf('target');
      await RuntimeTestObserver!.setScrollAwayPadding(
        scrollRef.current!.getScrollableNode()!,
        40
      );
      await waitForFrames(3);
      const moved = await geometryOf('target');
      expect(moved.y).toBe(target.y + 40, ComparisonMode.PIXEL);
      await advanceAnimationTimer(600);
      await expectCarrierBetween(source, moved, 0.5);
      await advanceAnimationTimer(600);
      await expectEventually(() => state.value.success).toBe(1);
    }
  );

  test('flies to a target that its container moves by the offset in its state', async () => {
    const state = counters();
    const transition = countedTransition(1200, state);
    await mockAnimationTimer({ autoAdvance: false });
    await render(
      <ContentOriginScreens active={false} transition={transition} />
    );
    await waitForFrames();
    const source = await geometryOf('source');
    const target = await geometryOf('target');
    await render(<ContentOriginScreens active transition={transition} />);
    await waitForFrames(3);
    await advanceAnimationTimer(600);
    await expectCarrierBetween(source, target, 0.5);
    await advanceAnimationTimer(600);
    await expectEventually(() => state.value.success).toBe(1);
    expect(state.value.failure).toBe(0);
  });

  test.each([
    ['builtIn', 'row'],
    ['custom', 'row'],
    ['progress', 'row'],
    ['custom', 'scrollView'],
    ['progress', 'scrollView'],
  ] as const)(
    'keeps one clock while a scroll view moves the target, transition: ${0}, clipped by: ${1}',
    async ([kind, clippedBy]) => {
      const state = counters();
      const transition = {
        builtIn: () => countedTransition(1200, state),
        custom: () => linearCustomTransition(1200, state),
        progress: () =>
          countedTransition(1200, state).defaultTransitionType(
            SharedTransitionType.PROGRESS_ANIMATION
          ),
      }[kind]();
      const screens = { clippedBy, transition };
      await mockAnimationTimer({ autoAdvance: false });
      await render(<ScrollScreens active={false} {...screens} />);
      await waitForFrames();
      const source = await geometryOf('source');
      const stop = await recordStarts(state);
      try {
        await render(<ScrollScreens active {...screens} />);
        await waitForFrames(3);
        const startClipY = await carrierClipY();
        await advanceAnimationTimer(300);
        const target = await geometryOf('target');
        const carrier = await geometryOf('source');
        const clipY = await carrierClipY();
        scrollRef.current!.scrollTo({ y: 100, animated: false });
        await waitForFrames(3);
        const scrolledTarget = await geometryOf('target');
        expect(scrolledTarget.y).toBe(target.y - 100, ComparisonMode.PIXEL);
        // A linear built-in run at a quarter of its time moves by a quarter of the scroll.
        const shift = kind === 'builtIn' ? 25 : 100;
        expect((await geometryOf('source')).y).toBe(
          carrier.y - shift,
          ComparisonMode.PIXEL
        );
        // The end of a ScrollView clip does not scroll, so the clip moves by three quarters of the scroll.
        const clipShift = clippedBy === 'row' ? shift : 75;
        expect(await carrierClipY()).toBe(
          clipY - clipShift,
          ComparisonMode.PIXEL
        );
        await render(<ScrollScreens active extraRow {...screens} />);
        await waitForFrames(3);
        expect(state.value.starts).toBe(1);
        await advanceAnimationTimer(300);
        const startShift = kind === 'builtIn' ? 0 : 100;
        await expectCarrierBetween(
          { ...source, y: source.y - startShift },
          scrolledTarget,
          0.5
        );
        const endClipY =
          clippedBy === 'row'
            ? scrolledTarget.y
            : source.y + styles.scrollView.top;
        expect(await carrierClipY()).toBe(
          (startClipY - startShift + endClipY) / 2,
          ComparisonMode.PIXEL
        );
        await advanceAnimationTimer(600);
        await expectEventually(() => state.value.success).toBe(1);
        await expectEndpoint();
        expect(state.value.starts).toBe(1);
        expect(state.value.failure).toBe(0);
      } finally {
        await stop();
      }
    }
  );

  test.each(['builtIn', 'custom', 'progress'] as const)(
    'follows a scroll view on the way back to its own slot, transition: %s',
    async (kind) => {
      const state = counters();
      const transition = {
        builtIn: () => countedTransition(1200, state),
        custom: () => linearCustomTransition(1200, state),
        progress: () =>
          countedTransition(1200, state).defaultTransitionType(
            SharedTransitionType.PROGRESS_ANIMATION
          ),
      }[kind]();
      await mockAnimationTimer({ autoAdvance: false });
      await render(
        <ScrolledSourceScreens active={false} transition={transition} />
      );
      await waitForFrames();
      const slot = await geometryOf('source');
      await render(<ScrolledSourceScreens active transition={transition} />);
      await waitForFrames(3);
      await advanceAnimationTimer(300);
      await render(
        <ScrolledSourceScreens active={false} transition={transition} />
      );
      await waitForFrames(3);
      await advanceAnimationTimer(300);
      const carrier = await geometryOf('source');
      const stop = await recordStarts(state);
      try {
        scrollRef.current!.scrollTo({ y: 100, animated: false });
        await waitForFrames(3);
        // A built-in run at a quarter of its time moves by a quarter of the scroll.
        const shift = kind === 'builtIn' ? 25 : 100;
        expect((await geometryOf('source')).y).toBe(
          carrier.y - shift,
          ComparisonMode.PIXEL
        );
        expect(state.value.starts).toBe(0);
        await advanceAnimationTimer(1200);
        await expectEventually(() => state.value.success).toBe(1);
        expect((await geometryOf('source')).y).toBe(
          slot.y - 100,
          ComparisonMode.PIXEL
        );
      } finally {
        await stop();
      }
    }
  );

  test('continues the animations of a new start without a scroll', async () => {
    const state = counters();
    const transition = springOriginYTransition();
    const originYAfterFlight = async (restarts: boolean) => {
      await render(<ScrollScreens active={false} transition={transition} />);
      await waitForFrames();
      await render(<ScrollScreens active transition={transition} />);
      await waitForFrames(3);
      for (let frame = 0; frame < 3; frame++) {
        await advanceAnimationTimer(SPRING_FRAME);
      }
      if (restarts) {
        await render(
          <ScrollScreens active targetWidth={110} transition={transition} />
        );
        await waitForFrames(3);
      }
      await advanceAnimationTimer(SPRING_FRAME);
      const { y } = await geometryOf('source');
      await render(<View />);
      await waitForFrames();
      return y;
    };
    await mockAnimationTimer({ autoAdvance: false });
    const withoutRestart = await originYAfterFlight(false);
    const stop = await recordStarts(state);
    try {
      const withRestart = await originYAfterFlight(true);
      expect(state.value.starts).toBe(2);
      expect(withRestart).toBe(withoutRestart, ComparisonMode.PIXEL);
    } finally {
      await stop();
    }
  });

  test.each(Object.keys(PARENT_TRANSFORMS) as ParentTransforms[])(
    'lands a built-in animation on a target under %s',
    async (parents) => {
      const state = counters();
      const transition = countedTransition(1200, state);
      await mockAnimationTimer({ autoAdvance: false });
      await render(
        <ParentTransformScreens
          active={false}
          parents={parents}
          transition={transition}
        />
      );
      await waitForFrames();
      await render(
        <ParentTransformScreens
          active
          parents={parents}
          transition={transition}
        />
      );
      await waitForFrames(3);
      await advanceAnimationTimer(1199);
      const carrier = await cornersOf('source');
      await advanceAnimationTimer(1);
      await expectEventually(() => state.value.success).toBe(1);
      const target = await cornersOf('target');
      const { tolerance } = PARENT_TRANSFORMS[parents];
      carrier.forEach((point, i) => {
        for (const axis of ['x', 'y'] as const) {
          expect(point[axis]).toBeWithinRange(
            target[i][axis] - tolerance,
            target[i][axis] + tolerance
          );
        }
      });
    }
  );

  test.each(['decomposable', 'zeroScale'] as const)(
    'interpolates the frame and the matrix like interpolateMatrix, matrices: %s',
    async (matrices) => {
      const quarter = 150;
      // The progress reaches 1 before the run ends, so the carrier still shows the last sample.
      const transition = SharedTransition.duration((quarter * 4) / 0.75).easing(
        (time) => {
          'worklet';
          return Math.min(1, time / 0.75);
        }
      );
      await mockAnimationTimer({ autoAdvance: false });
      await render(
        <MatrixScreens
          active={false}
          matrices={matrices}
          transition={transition}
        />
      );
      await waitForFrames();
      const start = await geometryOf('source');
      await render(
        <MatrixScreens active matrices={matrices} transition={transition} />
      );
      await waitForFrames(3);
      const target = await geometryOf('target');
      const interpolation = prepareMatrixInterpolation(
        start.matrix as AffineMatrixFlat,
        target.matrix as AffineMatrixFlat
      );
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        if (progress > 0) {
          await advanceAnimationTimer(quarter);
        }
        const carrier = await geometryOf('source');
        for (const key of ['x', 'y', 'width', 'height'] as const) {
          const expected = start[key] + progress * (target[key] - start[key]);
          expect(carrier[key]).toBeWithinRange(
            expected - FRAME_TOLERANCE,
            expected + FRAME_TOLERANCE
          );
        }
        const expectedMatrix = interpolateMatrix(progress, interpolation);
        carrier.matrix.forEach((cell, index) => {
          const tolerance = TRANSLATION_CELLS.includes(index)
            ? TRANSLATION_TOLERANCE
            : 1e-3;
          expect(cell).toBeWithinRange(
            expectedMatrix[index] - tolerance,
            expectedMatrix[index] + tolerance
          );
        });
      }
    }
  );
});

type Matrices = 'decomposable' | 'zeroScale';

function MatrixScreens({
  active,
  matrices,
  transition,
}: {
  active: boolean;
  matrices: Matrices;
  transition: SharedTransition;
}) {
  const sideProps = { matrices, transition };
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <MatrixView name="source" {...sideProps} />
      </SharedTransitionBoundary>
      {active && (
        <SharedTransitionBoundary isActive>
          <MatrixView name="target" {...sideProps} />
        </SharedTransitionBoundary>
      )}
    </View>
  );
}

function MatrixView({
  name,
  matrices,
  transition,
}: {
  name: 'source' | 'target';
  matrices: Matrices;
  transition: SharedTransition;
}) {
  return (
    <Animated.View
      ref={useTestRef(name)}
      sharedTransitionTag="matrix"
      sharedTransitionStyle={transition}
      style={matrixStyle(matrices, name)}
    />
  );
}

function matrixStyle(matrices: Matrices, name: 'source' | 'target') {
  if (matrices === 'zeroScale') {
    return name === 'source' ? styles.zeroScaleSource : styles.identityTarget;
  }
  return name === 'source' ? styles.matrixSource : styles.matrixTarget;
}

const FRAME_TOLERANCE =
  Platform.OS === 'ios' ? 0.01 : 1 / PixelRatio.get() + 0.01;
const TRANSLATION_CELLS = [12, 13, 14];
// Android applies the transform origin in pixels, so the translation of the view can differ by one pixel.
const TRANSLATION_TOLERANCE = Platform.OS === 'ios' ? 0.01 : FRAME_TOLERANCE;

async function geometryOf(name: string) {
  const component = getTestComponent(name);
  const tag = component.getTag();
  const [location, transform, props] = await Promise.all([
    RuntimeTestObserver!.observeLocationOnScreen(tag),
    RuntimeTestObserver!.observeTransform(tag),
    component.getMountedViewProps(),
  ]);
  return {
    x: location!.x,
    y: location!.y,
    width: props!.width,
    height: props!.height,
    matrix: [...transform!.matrix],
  };
}

type Geometry = Awaited<ReturnType<typeof geometryOf>>;

async function expectCarrierBetween(
  source: Geometry,
  target: Geometry,
  progress: number
) {
  const carrier = await geometryOf('source');
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(carrier[key]).toBe(
      source[key] + progress * (target[key] - source[key]),
      ComparisonMode.PIXEL
    );
  }
}

async function carrierClipY() {
  const content = await RuntimeTestObserver!.observeParent(
    getTestComponent('source').getTag()
  );
  const clip = await RuntimeTestObserver!.observeParent(content ?? -1);
  return (await RuntimeTestObserver!.observeLocationOnScreen(clip ?? -1))!.y;
}

// An outline on a view that clips makes React Native put a native view between it and its children.
function NativeParentScreens({
  active,
  transition,
}: {
  active: boolean;
  transition: SharedTransition;
}) {
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          ref={useTestRef('source')}
          sharedTransitionTag="native-parent"
          sharedTransitionStyle={transition}
          style={styles.source}
        />
      </SharedTransitionBoundary>
      <View collapsable={false} style={styles.nativeParentHost}>
        <View ref={useTestRef('nativeHolder')} collapsable={false}>
          <SharedTransitionBoundary isActive={active}>
            <Animated.View
              ref={useTestRef('target')}
              sharedTransitionTag="native-parent"
              sharedTransitionStyle={transition}
              style={styles.target}
            />
          </SharedTransitionBoundary>
        </View>
      </View>
    </View>
  );
}

function ContentOriginScreens({
  active,
  transition,
}: {
  active: boolean;
  transition: SharedTransition;
}) {
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          ref={useTestRef('source')}
          sharedTransitionTag="content-origin"
          sharedTransitionStyle={transition}
          style={styles.source}
        />
      </SharedTransitionBoundary>
      <RuntimeTestContentOriginView style={styles.contentOriginHost}>
        <SharedTransitionBoundary isActive={active}>
          <Animated.View
            ref={useTestRef('target')}
            sharedTransitionTag="content-origin"
            sharedTransitionStyle={transition}
            style={styles.target}
          />
        </SharedTransitionBoundary>
      </RuntimeTestContentOriginView>
    </View>
  );
}

const scrollRef = createRef<ComponentRef<typeof ScrollView>>();

type ClippedBy = 'row' | 'scrollView';

function ScrollScreens({
  active,
  clippedBy = 'row',
  extraRow = false,
  targetWidth = 90,
  transition,
}: {
  active: boolean;
  clippedBy?: ClippedBy;
  extraRow?: boolean;
  targetWidth?: number;
  transition: SharedTransition;
}) {
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          ref={useTestRef('source')}
          sharedTransitionTag="scrolled-target"
          sharedTransitionStyle={transition}
          style={styles.source}
        />
      </SharedTransitionBoundary>
      {active && (
        <ScrolledTarget
          clippedBy={clippedBy}
          extraRow={extraRow}
          targetWidth={targetWidth}
          transition={transition}
        />
      )}
    </View>
  );
}

function ScrolledTarget({
  clippedBy,
  extraRow,
  targetWidth,
  transition,
}: {
  clippedBy: ClippedBy;
  extraRow: boolean;
  targetWidth: number;
  transition: SharedTransition;
}) {
  return (
    <ScrollView ref={scrollRef} style={styles.scrollView}>
      <SharedTransitionBoundary isActive>
        <View style={styles.scrollContent}>
          <View style={[styles.row, clippedBy === 'row' && styles.clipped]}>
            <Animated.View
              ref={useTestRef('target')}
              sharedTransitionTag="scrolled-target"
              sharedTransitionStyle={transition}
              style={[styles.target, { width: targetWidth }]}
            />
          </View>
          {extraRow && <View style={styles.row} />}
        </View>
      </SharedTransitionBoundary>
    </ScrollView>
  );
}

function ScrolledSourceScreens({
  active,
  transition,
}: {
  active: boolean;
  transition: SharedTransition;
}) {
  return (
    <View style={styles.root}>
      <ScrollView ref={scrollRef} style={styles.scrollView}>
        <SharedTransitionBoundary isActive={!active}>
          <View style={styles.scrollContent}>
            <Animated.View
              ref={useTestRef('source')}
              sharedTransitionTag="scrolled-source"
              sharedTransitionStyle={transition}
              style={styles.source}
            />
          </View>
        </SharedTransitionBoundary>
      </ScrollView>
      <SharedTransitionBoundary isActive={active}>
        <Animated.View
          sharedTransitionTag="scrolled-source"
          sharedTransitionStyle={transition}
          style={styles.target}
        />
      </SharedTransitionBoundary>
    </View>
  );
}

function ParentTransformScreens({
  active,
  parents,
  transition,
}: {
  active: boolean;
  parents: ParentTransforms;
  transition: SharedTransition;
}) {
  const { outer, inner, target }: ParentTransformCase =
    PARENT_TRANSFORMS[parents];
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          sharedTransitionTag="parent-transforms"
          sharedTransitionStyle={transition}
          style={styles.target}>
          <Corners name="source" />
        </Animated.View>
      </SharedTransitionBoundary>
      <View style={styles.parents}>
        <View style={[styles.transformedParent, { transform: outer }]}>
          <View style={[styles.transformedParent, { transform: inner }]}>
            <SharedTransitionBoundary isActive={active}>
              <Animated.View
                sharedTransitionTag="parent-transforms"
                sharedTransitionStyle={transition}
                style={[styles.target, { transform: target }]}>
                <Corners name="target" />
              </Animated.View>
            </SharedTransitionBoundary>
          </View>
        </View>
      </View>
    </View>
  );
}

// A carrier keeps the layout of its children, so the source has the size of the target.
function Corners({ name }: { name: 'source' | 'target' }) {
  return (
    <>
      <View
        ref={useTestRef(`${name}TL`)}
        collapsable={false}
        style={styles.cornerTL}
      />
      <View
        ref={useTestRef(`${name}BR`)}
        collapsable={false}
        style={styles.cornerBR}
      />
    </>
  );
}

function Screens({
  active,
  transition,
  targetTransition = transition,
  offset,
  nested = false,
  sameGeometry = false,
  targetWidth = 90,
  targetRotation,
}: {
  active: boolean;
  transition: SharedTransition;
  targetTransition?: SharedTransition;
  offset: SharedValue<number>;
  nested?: boolean;
  sameGeometry?: boolean;
  targetWidth?: number;
  targetRotation?: string;
}) {
  const sideProps = {
    offset,
    nested,
    sameGeometry,
    targetWidth,
    targetRotation,
  };
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Side name="source" transition={transition} {...sideProps} />
      </SharedTransitionBoundary>
      {active && (
        <SharedTransitionBoundary isActive>
          <Side name="target" transition={targetTransition} {...sideProps} />
        </SharedTransitionBoundary>
      )}
    </View>
  );
}

const outerTransition = SharedTransition.duration(2400).easing(Easing.linear);

function Side({
  name,
  transition,
  offset,
  nested,
  sameGeometry,
  targetWidth = 90,
  targetRotation,
}: {
  name: 'source' | 'target';
  transition: SharedTransition;
  offset: SharedValue<number>;
  nested: boolean;
  sameGeometry: boolean;
  targetWidth?: number;
  targetRotation?: string;
}) {
  const outer = useTestRef(`${name}Outer`);
  const child = useTestRef(name);
  const motionRef = useTestRef(`${name}Motion`);
  const target = name === 'target';
  const motion = useAnimatedStyle(() => ({
    transform: [{ translateX: target ? offset.value : 0 }],
  }));
  return (
    <Animated.View
      ref={outer}
      sharedTransitionTag={nested ? 'moving-outer' : undefined}
      sharedTransitionStyle={nested ? outerTransition : undefined}
      style={[styles.outer, nested && target && { width: 260 }]}>
      <Animated.View ref={motionRef} style={motion}>
        <Animated.View
          ref={child}
          sharedTransitionTag="moving-child"
          sharedTransitionStyle={transition}
          style={
            target
              ? [
                  styles.target,
                  sameGeometry ? styles.sameGeometry : { width: targetWidth },
                  targetRotation !== undefined && {
                    transform: [{ rotate: targetRotation }],
                  },
                ]
              : styles.source
          }
        />
      </Animated.View>
    </Animated.View>
  );
}

function counters() {
  return makeMutable({
    starts: 0,
    success: 0,
    failure: 0,
  });
}

function countedTransition(
  duration: number,
  state: ReturnType<typeof counters>
) {
  return SharedTransition.duration(duration)
    .easing(Easing.linear)
    .withCallback(completionCounter(state));
}

// Android draws the inverse rotations a few points away from the same transform on the carrier (measured).
const PARENT_TRANSFORMS = {
  'parents with inverse rotations': {
    outer: [{ rotateX: '-60deg' }],
    inner: [{ rotateX: '60deg' }],
    tolerance: Platform.OS === 'ios' ? 1 : 10,
  },
  'a parent turned by 360deg, with a perspective on the target': {
    outer: [{ rotateX: '360deg' }],
    target: [{ perspective: 200 }, { rotateY: '50deg' }],
    tolerance: 1,
  },
  'a translated parent, with a perspective on the target': {
    outer: [{ translateX: 1 }],
    target: [{ perspective: 200 }, { rotateY: '50deg' }],
    tolerance: 1,
  },
} satisfies Record<string, ParentTransformCase>;

type ParentTransformCase = {
  outer: ViewStyle['transform'];
  inner?: ViewStyle['transform'];
  target?: ViewStyle['transform'];
  tolerance: number;
};

type ParentTransforms = keyof typeof PARENT_TRANSFORMS;

function cornersOf(name: 'source' | 'target') {
  return Promise.all(
    ['TL', 'BR'].map(
      async (corner) =>
        (await RuntimeTestObserver!.observeLocationOnScreen(
          getTestComponent(`${name}${corner}`).getTag()
        ))!
    )
  );
}

function linearCustomTransition(
  duration: number,
  state: ReturnType<typeof counters>
) {
  const config = { duration, easing: Easing.linear };
  return SharedTransition.custom((values) => {
    'worklet';
    return {
      originX: withTiming(values.targetOriginX, config),
      originY: withTiming(values.targetOriginY, config),
      width: withTiming(values.targetWidth, config),
      height: withTiming(values.targetHeight, config),
    };
  })
    .duration(duration)
    .easing(Easing.linear)
    .withCallback(completionCounter(state));
}

function springOriginYTransition() {
  const config = { duration: 1200, easing: Easing.linear };
  return SharedTransition.custom((values) => {
    'worklet';
    return {
      originX: withTiming(values.targetOriginX, config),
      originY: withSpring(values.targetOriginY),
      width: withTiming(values.targetWidth, config),
      height: withTiming(values.targetHeight, config),
    };
  });
}

// A mocked clock moves a spring by at most 64 ms in a frame.
const SPRING_FRAME = 50;

function completionCounter(state: ReturnType<typeof counters>) {
  return (finished: boolean) => {
    'worklet';
    state.modify((value) => ({
      ...value,
      success: value.success + Number(finished),
      failure: value.failure + Number(!finished),
    }));
  };
}

async function recordStarts(state: ReturnType<typeof counters>) {
  await runOnUIBlocking(() => {
    'worklet';
    const original = global.LayoutAnimationsManager;
    global.originalLayoutAnimationsManager = original;
    global.LayoutAnimationsManager = {
      start: (tag, type, values, config) => {
        if (Number(type) === 4)
          state.modify((value) => ({ ...value, starts: value.starts + 1 }));
        original.start(tag, type, values, config);
      },
      stop: original.stop,
    };
  });
  return () =>
    runOnUIBlocking(() => {
      'worklet';
      global.LayoutAnimationsManager = global.originalLayoutAnimationsManager;
    });
}

function props(name: string) {
  return getTestComponent(name).getMountedViewProps();
}

async function translation() {
  return (
    (
      await RuntimeTestObserver?.observeTransform(
        getTestComponent('source').getTag()
      )
    )?.translateX ?? 0
  );
}

async function expectTranslation(value: number) {
  if (RuntimeTestObserver) {
    expect(
      (
        await RuntimeTestObserver.observeTransform(
          getTestComponent('source').getTag()
        )
      )?.translateX
    ).toBe(value, ComparisonMode.PIXEL);
  }
}

async function expectChildEnd() {
  const child = await props('source');
  expect(child?.width).toBe(90, ComparisonMode.PIXEL);
  expect(child?.backgroundColor).toBe('#0000ff', ComparisonMode.COLOR);
  expect(child?.opacity).toBeWithinRange(0.599, 0.601);
}

async function expectEndpoint(targetWidth = 90) {
  await expectEventually(async () => {
    const opacity = (await props('target'))?.opacity;
    return opacity !== undefined && Math.abs(opacity - 0.6) < 0.001;
  }).toBe(true);
  expect((await props('target'))?.width).toBe(
    targetWidth,
    ComparisonMode.PIXEL
  );
}

const styles = StyleSheet.create({
  root: { width: 380, height: 600 },
  parents: { position: 'absolute', top: 100, width: 380, height: 400 },
  transformedParent: { flex: 1, paddingTop: 50, paddingLeft: 60 },
  cornerTL: { position: 'absolute', left: 0, top: 0, width: 2, height: 2 },
  cornerBR: { position: 'absolute', right: 0, bottom: 0, width: 2, height: 2 },
  outer: { position: 'absolute', width: 200, height: 200 },
  source: { width: 30, height: 30, backgroundColor: '#ff0000', opacity: 0.8 },
  target: { width: 90, height: 90, backgroundColor: '#0000ff', opacity: 0.6 },
  sameGeometry: { width: 30, height: 30 },
  scrollView: { position: 'absolute', top: 100, width: 380, height: 400 },
  scrollContent: { paddingTop: 200, paddingBottom: 800, paddingLeft: 120 },
  row: { width: 120, height: 120 },
  clipped: { overflow: 'hidden' },
  contentOriginHost: {
    marginTop: 40,
    marginLeft: 120,
    width: 200,
    height: 300,
  },
  nativeParentHost: {
    marginTop: 40,
    marginLeft: 120,
    width: 200,
    height: 500,
    overflow: 'hidden',
    outlineWidth: 1,
  },
  matrixSource: {
    width: 40,
    height: 40,
    backgroundColor: '#ff0000',
    transform: [{ translateX: 10 }, { rotate: '15deg' }],
  },
  matrixTarget: {
    position: 'absolute',
    left: 150,
    top: 250,
    width: 120,
    height: 80,
    backgroundColor: '#0000ff',
    transform: [{ translateY: 20 }, { rotate: '105deg' }, { scale: 1.5 }],
  },
  zeroScaleSource: {
    width: 40,
    height: 40,
    backgroundColor: '#ff0000',
    transform: [{ scale: 0 }],
  },
  identityTarget: {
    position: 'absolute',
    left: 150,
    top: 250,
    width: 120,
    height: 80,
    backgroundColor: '#0000ff',
  },
});
