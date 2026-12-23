import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import type {
  AnimatableValueObject,
  MeasuredDimensions,
} from 'react-native-reanimated';
import Animated, {
  Easing,
  measure,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import {
  describe,
  expect,
  getSharedValue,
  notify,
  registerValue,
  render,
  test,
  waitForNotification,
  waitForNotifications,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

const DEFAULT_STYLE = {
  width: 100,
  height: 50,
  margin: 0,
  top: 0,
  left: 0,
};
const DEFAULT_PARENT_MARGIN = 50;
const PARENT_BORDER = 2;

type TestCase = {
  initialStyle: AnimatableValueObject;
  finalStyle: AnimatableValueObject;
  initialParentMargin: number;
  finalParentMargin: number;
};

describe('Test measuring component before and after animation of the component and its parent', () => {
  const INITIAL_MEASURE = 'INITIAL_MEASURE';
  const FINAL_MEASURE = 'FINAL_MEASURE';
  const INITIAL_MEASURED = 'INITIAL_MEASURED';
  const FINAL_MEASURED = 'FINAL_MEASURED';
  const readMeasurement = async (name: string) => {
    const measured = (await getSharedValue(
      name
    )) as unknown as MeasuredDimensions | null;
    if (measured === null) {
      throw new Error(`measure returned null for ${name}`);
    }
    return measured;
  };

  const MeasuredComponent = ({
    initialStyle,
    finalStyle,
    initialParentMargin,
    finalParentMargin,
  }: TestCase) => {
    const measuredInitial = useSharedValue<MeasuredDimensions | null>(null);
    const measuredFinal = useSharedValue<MeasuredDimensions | null>(null);

    const styleSV = useSharedValue(initialStyle);
    const parentMarginSV = useSharedValue(initialParentMargin);

    registerValue(INITIAL_MEASURE, measuredInitial);
    registerValue(FINAL_MEASURE, measuredFinal);

    const ref = useAnimatedRef();

    const animatedStyle = useAnimatedStyle(() => {
      return styleSV.value;
    });

    const parentMargin = useAnimatedStyle(() => {
      return { margin: parentMarginSV.value };
    });

    useEffect(() => {
      scheduleOnUI(() => {
        measuredInitial.value = measure(ref);
        notify(INITIAL_MEASURED);

        // The animations start here, after the initial measurement, so the
        // initial measurement cannot see a view that is already animating.
        styleSV.value = withTiming(
          finalStyle,
          { duration: 300 },
          (finished) => {
            if (!finished) {
              return;
            }
            // The callback runs before the last frame of the animation is
            // committed, so the final layout is there one frame later.
            requestAnimationFrame(() => {
              measuredFinal.value = measure(ref);
              notify(FINAL_MEASURED);
            });
          }
        );
        parentMarginSV.value = withTiming(finalParentMargin, {
          duration: 200,
        });
      });
    });

    return (
      <Animated.View style={[styles.container, parentMargin]}>
        <Animated.View ref={ref} style={[styles.smallBox, animatedStyle]} />
      </Animated.View>
    );
  };

  test.each([
    {
      initialStyle: { width: 40 },
      finalStyle: { width: 100 },
      initialParentMargin: 30,
      finalParentMargin: 60,
    },
    {
      initialStyle: { height: 40 },
      finalStyle: { height: 100 },
      initialParentMargin: 30,
      finalParentMargin: 60,
    },
    {
      initialStyle: { margin: 40 },
      finalStyle: { margin: 60 },
      initialParentMargin: 30,
      finalParentMargin: 60,
    },
    {
      initialStyle: { height: 80, width: 20 },
      finalStyle: { height: 25, width: 85 },
      initialParentMargin: 30,
      finalParentMargin: 60,
    },
    {
      initialStyle: { height: 40, width: 40, margin: 40 },
      finalStyle: { height: 100, width: 100, margin: 60 },
      initialParentMargin: 0,
      finalParentMargin: 100,
    },
    {
      initialStyle: { height: 40, width: 40, margin: 40, top: 0 },
      finalStyle: { height: 100, width: 100, margin: 60, top: 40 },
      initialParentMargin: 30,
      finalParentMargin: 30,
    },
    {
      initialStyle: { height: 40, width: 40, margin: 40, left: 0 },
      finalStyle: { height: 100, width: 100, margin: 60, left: 40 },
      initialParentMargin: 0,
      finalParentMargin: 0,
    },
    {
      initialStyle: { height: 40, width: 40, margin: 40, left: 0, top: 50 },
      finalStyle: { height: 100, width: 100, margin: 60, left: 40, top: 0 },
      initialParentMargin: 100,
      finalParentMargin: 60,
    },
  ] as Array<TestCase>)(
    'Measure test *****%#*****',
    async ({
      initialStyle,
      finalStyle,
      initialParentMargin,
      finalParentMargin,
    }) => {
      await render(
        <MeasuredComponent
          initialStyle={initialStyle}
          finalStyle={finalStyle}
          initialParentMargin={initialParentMargin}
          finalParentMargin={finalParentMargin}
        />
      );

      await waitForNotifications([INITIAL_MEASURED, FINAL_MEASURED]);

      const measuredInitial = await readMeasurement(INITIAL_MEASURE);
      const measuredFinal = await readMeasurement(FINAL_MEASURE);

      const finalStyleFull = { ...DEFAULT_STYLE, ...finalStyle };
      const initialStyleFull = { ...DEFAULT_STYLE, ...initialStyle };

      expect(measuredFinal.height).toBe(
        finalStyleFull.height,
        ComparisonMode.PIXEL
      );
      expect(measuredInitial.height).toBe(
        initialStyleFull.height,
        ComparisonMode.PIXEL
      );
      expect(measuredFinal.width).toBe(
        finalStyleFull.width,
        ComparisonMode.PIXEL
      );
      expect(measuredInitial.width).toBe(
        initialStyleFull.width,
        ComparisonMode.PIXEL
      );

      const expectedFinalDistanceFromLeft =
        PARENT_BORDER + finalStyleFull.margin + finalStyleFull.left;
      const expectedInitialDistanceFromLeft =
        PARENT_BORDER + initialStyleFull.margin + initialStyleFull.left;

      expect(measuredFinal.x).toBe(
        expectedFinalDistanceFromLeft,
        ComparisonMode.PIXEL
      );
      expect(measuredInitial.x).toBe(
        expectedInitialDistanceFromLeft,
        ComparisonMode.PIXEL
      );

      expect(measuredFinal.pageX).toBe(
        expectedFinalDistanceFromLeft + finalParentMargin,
        ComparisonMode.PIXEL
      );
      expect(measuredInitial.pageX).toBe(
        expectedInitialDistanceFromLeft + initialParentMargin,
        ComparisonMode.PIXEL
      );

      const expectedFinalDistanceFromTop =
        PARENT_BORDER + finalStyleFull.margin + finalStyleFull.top;
      const expectedInitialDistanceFromTop =
        PARENT_BORDER + initialStyleFull.margin + initialStyleFull.top;

      expect(measuredFinal.y).toBe(
        expectedFinalDistanceFromTop,
        ComparisonMode.PIXEL
      );
      expect(measuredInitial.y).toBe(
        expectedInitialDistanceFromTop,
        ComparisonMode.PIXEL
      );

      // `pageY` includes everything above the test component (the safe area
      // and the status of the test runner), which differs between devices, so
      // only the change between the two measurements is checked.
      expect(measuredFinal.pageY - measuredInitial.pageY).toBe(
        expectedFinalDistanceFromTop -
          expectedInitialDistanceFromTop +
          finalParentMargin -
          initialParentMargin,
        ComparisonMode.PIXEL
      );
    }
  );
});

describe('Test measuring component during the animation', () => {
  const DURATION = 500;
  const FINAL_WIDTH = 300;
  const OBSERVED_WIDTHS_REF = 'OBSERVED_WIDTHS_REF';
  const SAMPLED_AFTER_END = 'SAMPLED_AFTER_END';
  // A margin past `DURATION` so that the sample is taken after the frame in
  // which the animation finished, whatever frame it started in.
  const AFTER_END = DURATION + 50;
  const TestComponent = () => {
    const width = useSharedValue(0);
    // Each sample is [measured width, time of the previous frame]. `measure`
    // in a frame callback returns the layout committed in the previous frame.
    const observedWidths = useSharedValue<Array<[number | null, number]>>([]);
    const notified = useSharedValue(false);
    registerValue(OBSERVED_WIDTHS_REF, observedWidths);
    const ref = useAnimatedRef();

    useFrameCallback(({ timeSinceFirstFrame, timeSincePreviousFrame }) => {
      if (timeSinceFirstFrame === 0) {
        width.value = withTiming(FINAL_WIDTH, {
          easing: Easing.linear,
          duration: DURATION,
        });
      } else if (timeSinceFirstFrame !== timeSincePreviousFrame) {
        const observedWidth = measure(ref)?.width ?? null;
        const previousFrameTime =
          timeSinceFirstFrame - (timeSincePreviousFrame || 0);
        observedWidths.value = [
          ...observedWidths.value,
          [observedWidth, previousFrameTime],
        ];
        if (previousFrameTime >= AFTER_END && !notified.value) {
          notified.value = true;
          notify(SAMPLED_AFTER_END);
        }
      }
    });

    const animatedStyle = useAnimatedStyle(() => {
      return { width: width.value };
    });

    return (
      <View style={styles.container}>
        <Animated.View ref={ref} style={[styles.smallBox, animatedStyle]} />
      </View>
    );
  };

  test('Test that measurements of withTiming match the expectations', async () => {
    await render(<TestComponent />);
    await waitForNotification(SAMPLED_AFTER_END);
    const observedWidths =
      await getSharedValue<Array<[number | null, number]>>(OBSERVED_WIDTHS_REF);
    // The last sample was taken after the end of the animation.
    expect(observedWidths[observedWidths.length - 1][0]).toBe(
      FINAL_WIDTH,
      ComparisonMode.PIXEL
    );
    observedWidths.forEach(([width, previousFrameTime]) => {
      expect(width).not.toBeNullable();
      if (width === null) {
        return;
      }
      const expectedWidth = Math.min(
        FINAL_WIDTH,
        (previousFrameTime * FINAL_WIDTH) / DURATION
      );
      expect(width).toBe(expectedWidth, ComparisonMode.PIXEL);
    });
  });
});

const styles = StyleSheet.create({
  container: {
    flexDirection: 'column',
    margin: DEFAULT_PARENT_MARGIN,
    borderColor: 'darkseagreen',
    borderWidth: PARENT_BORDER,
    borderRadius: 10,
  },
  smallBox: {
    ...DEFAULT_STYLE,
    backgroundColor: 'mediumseagreen',
    borderColor: 'seagreen',
    borderWidth: 2,
    borderRadius: 10,
  },
});
