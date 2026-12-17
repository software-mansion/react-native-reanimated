import type { ReactNode } from 'react';
import { memo } from 'react';
import type { ViewProps } from 'react-native';
import { StyleSheet, Text, View } from 'react-native';
import type { AnimatedRef, SharedValue } from 'react-native-reanimated';
import Animated, {
  makeMutable,
  measure,
  useAnimatedProps,
  useAnimatedRef,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';

import {
  describe,
  expect,
  expectEventually,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';

const BOX_REF = 'RERENDER_AFTER_COMMIT_BOX';
const WIDTH = 100;
const ANIMATION_MS = 100;

type BoxProps = { value: SharedValue<number> };

const MemoBox = memo(function MemoBox({
  Box,
  value,
}: BoxProps & { Box: (props: BoxProps) => ReactNode; version: number }) {
  return <Box value={value} />;
});

/**
 * A new `label` commits a React update that skips the memoized box, and a new
 * `version` renders the box again.
 */
function LabelAndBox({
  label,
  version,
  ...boxProps
}: BoxProps & {
  Box: (props: BoxProps) => ReactNode;
  label: string;
  version: number;
}) {
  return (
    <View style={styles.container}>
      <Text>{label}</Text>
      <MemoBox {...boxProps} version={version} />
    </View>
  );
}

async function expectAnimatedValueAfterRerender({
  Box,
  from,
  to,
  read,
  comparisonMode,
}: {
  Box: (props: BoxProps) => ReactNode;
  from: number;
  to: number;
  read: () => Promise<number>;
  comparisonMode: ComparisonMode;
}) {
  const value = makeMutable(from);
  await render(<LabelAndBox Box={Box} value={value} label="a" version={0} />);
  await expectEventually(read).toBe(from, comparisonMode);

  value.value = withTiming(to, { duration: ANIMATION_MS });
  await wait(2 * ANIMATION_MS);

  // A layout read sees a value written directly to the view only once a React
  // commit has carried it into the shadow tree.
  await render(<LabelAndBox Box={Box} value={value} label="b" version={0} />);
  await expectEventually(read).toBe(to, comparisonMode);
  await render(<LabelAndBox Box={Box} value={value} label="b" version={1} />);
  await waitForFrames(2);

  expect(await read()).toBe(to, comparisonMode);
}

function InlineOrStaticWidthBox({
  width,
  label,
}: {
  width: SharedValue<number> | number;
  label: string;
}) {
  const ref = useTestRef(BOX_REF);
  return (
    <View style={styles.container}>
      <Text>{label}</Text>
      <Animated.View ref={ref} style={[styles.box, { width }]} />
    </View>
  );
}

function WidthUnderAnimatedStyleBox({
  width,
  isWide,
}: {
  width: SharedValue<number> | number;
  isWide: SharedValue<boolean>;
}) {
  const ref = useTestRef(BOX_REF);
  const animatedStyle = useAnimatedStyle(() =>
    isWide.value ? { opacity: 1, width: 3 * WIDTH } : { opacity: 1 }
  );
  return (
    <View style={styles.container}>
      <Animated.View ref={ref} style={[styles.box, { width }, animatedStyle]} />
    </View>
  );
}

async function readMountedViewProp(prop: 'width' | 'opacity') {
  return (await getTestComponent(BOX_REF).getMountedViewProps())?.[prop] ?? -1;
}

function InlineStyleBox({ value }: BoxProps) {
  const ref = useTestRef(BOX_REF);
  return <Animated.View ref={ref} style={[styles.box, { width: value }]} />;
}

function AnimatedStyleBox({ value }: BoxProps) {
  const ref = useTestRef(BOX_REF);
  const animatedStyle = useAnimatedStyle(() => ({ width: value.value }));
  return <Animated.View ref={ref} style={[styles.box, animatedStyle]} />;
}

// The New Architecture reads style props passed at the top level of a `View`,
// and `View` is the only host whose mounted props the tests can read.
const AnimatedViewWithOpacityProp = Animated.View as unknown as (
  props: ViewProps & {
    ref: ReturnType<typeof useTestRef>;
    opacity?: SharedValue<number>;
    animatedProps?: Partial<{ opacity: number }>;
  }
) => ReactNode;

function InlineTopLevelPropBox({ value }: BoxProps) {
  const ref = useTestRef(BOX_REF);
  return (
    <AnimatedViewWithOpacityProp ref={ref} style={styles.box} opacity={value} />
  );
}

function AnimatedPropsBox({ value }: BoxProps) {
  const ref = useTestRef(BOX_REF);
  const animatedProps = useAnimatedProps(() => ({ opacity: value.value }));
  return (
    <AnimatedViewWithOpacityProp
      ref={ref}
      style={styles.box}
      animatedProps={animatedProps}
    />
  );
}

const transformRefs: {
  box?: AnimatedRef<View>;
  reference?: AnimatedRef<View>;
} = {};

function InlineTransformBox({ value }: BoxProps) {
  const reference = useAnimatedRef<View>();
  const box = useAnimatedRef<View>();
  transformRefs.reference = reference;
  transformRefs.box = box;
  return (
    <View>
      <View ref={reference} style={styles.box} />
      <Animated.View
        ref={box}
        style={[styles.box, { transform: [{ translateX: value }] }]}
      />
    </View>
  );
}

async function readTranslateX() {
  const { box, reference } = transformRefs;
  return runOnUIBlocking<number>(() => {
    'worklet';
    const boxLayout = measure(box!);
    const referenceLayout = measure(reference!);
    if (!boxLayout || !referenceLayout) {
      return -1;
    }
    return boxLayout.pageX - referenceLayout.pageX;
  });
}

describe('animated values after an unrelated React commit and a re-render', () => {
  test('inline shared value in style', async () => {
    await expectAnimatedValueAfterRerender({
      Box: InlineStyleBox,
      from: WIDTH,
      to: 2 * WIDTH,
      read: () => readMountedViewProp('width'),
      comparisonMode: ComparisonMode.PIXEL,
    });
  });

  test('inline shared value in a transform', async () => {
    await expectAnimatedValueAfterRerender({
      Box: InlineTransformBox,
      from: 0,
      to: WIDTH,
      read: readTranslateX,
      comparisonMode: ComparisonMode.PIXEL,
    });
  });

  test('inline shared value as a top-level prop', async () => {
    await expectAnimatedValueAfterRerender({
      Box: InlineTopLevelPropBox,
      from: 0.5,
      to: 0.25,
      read: () => readMountedViewProp('opacity'),
      comparisonMode: ComparisonMode.FLOAT_DISTANCE,
    });
  });

  test('static value that replaces an inline shared value', async () => {
    const width = makeMutable(WIDTH);
    await render(<InlineOrStaticWidthBox width={width} label="a" />);
    width.value = withTiming(2 * WIDTH, { duration: ANIMATION_MS });
    await wait(2 * ANIMATION_MS);
    await render(<InlineOrStaticWidthBox width={width} label="b" />);
    await expectEventually(() => readMountedViewProp('width')).toBe(
      2 * WIDTH,
      ComparisonMode.PIXEL
    );

    await render(<InlineOrStaticWidthBox width={WIDTH} label="b" />);
    await render(<InlineOrStaticWidthBox width={WIDTH} label="c" />);

    await expectEventually(() => readMountedViewProp('width')).toBe(
      WIDTH,
      ComparisonMode.PIXEL
    );
  });

  test('static value under a key that an animated style added after mount', async () => {
    const width = makeMutable(WIDTH);
    const isWide = makeMutable(false);
    await render(<WidthUnderAnimatedStyleBox width={width} isWide={isWide} />);
    isWide.value = true;
    await expectEventually(() => readMountedViewProp('width')).toBe(
      3 * WIDTH,
      ComparisonMode.PIXEL
    );

    await render(<WidthUnderAnimatedStyleBox width={WIDTH} isWide={isWide} />);
    await waitForFrames(5);

    expect(await readMountedViewProp('width')).toBe(
      3 * WIDTH,
      ComparisonMode.PIXEL
    );
  });

  test('useAnimatedStyle', async () => {
    await expectAnimatedValueAfterRerender({
      Box: AnimatedStyleBox,
      from: WIDTH,
      to: 2 * WIDTH,
      read: () => readMountedViewProp('width'),
      comparisonMode: ComparisonMode.PIXEL,
    });
  });

  test('useAnimatedProps', async () => {
    await expectAnimatedValueAfterRerender({
      Box: AnimatedPropsBox,
      from: 0.5,
      to: 0.25,
      read: () => readMountedViewProp('opacity'),
      comparisonMode: ComparisonMode.FLOAT_DISTANCE,
    });
  });
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'flex-start',
  },
  box: {
    backgroundColor: 'red',
    height: 50,
    width: WIDTH,
  },
});
