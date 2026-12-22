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
  withDelay,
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
  wait,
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
      setTimeout(() => {
        scheduleOnUI(() => {
          measuredInitial.value = measure(ref);
          notify(INITIAL_MEASURED);

          // The animations start here, after the initial measurement, so a
          // late timer cannot measure a view that is already animating.
          styleSV.value = withDelay(
            400,
            withTiming(finalStyle, { duration: 300 }, () => {
              // The callback runs before the last frame of the animation is
              // committed, so the final layout is there one frame later.
              requestAnimationFrame(() => {
                measuredFinal.value = measure(ref);
                notify(FINAL_MEASURED);
              });
            })
          );
          parentMarginSV.value = withDelay(
            400,
            withTiming(finalParentMargin, { duration: 200 }, () => {})
          );
        });
      }, 50);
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

      const measuredInitial = (await getSharedValue(
        INITIAL_MEASURE
      )) as unknown as MeasuredDimensions;
      const measuredFinal = (await getSharedValue(
        FINAL_MEASURE
      )) as unknown as MeasuredDimensions;

      // Check the distance from the top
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

      // Unfortunately we can't directly verify the distance from the top - it relies on top bar width
      // Therefore we will check that the differences between initial and final values are valid
      // And the differences between absolute and relative views -as well
      const expectedTopDiffRelative =
        finalStyleFull.top +
        finalStyleFull.margin -
        initialStyleFull.top -
        initialStyleFull.margin;
      const expectedTopDiffAbsolute =
        expectedTopDiffRelative + finalParentMargin - initialParentMargin;

      expect(measuredFinal.y - measuredInitial.y).toBe(
        expectedTopDiffRelative,
        ComparisonMode.PIXEL
      );

      expect(measuredFinal.pageY - measuredInitial.pageY).toBe(
        expectedTopDiffAbsolute,
        ComparisonMode.PIXEL
      );
    }
  );
});

describe('Test measuring component during the animation', () => {
  const DURATION = 500;
  const FINAL_WIDTH = 300;
  const OBSERVED_WIDTHS_REF = 'OBSERVED_WIDTHS_REF';
  const TestComponent = () => {
    const width = useSharedValue(0);
    const observedWidths = useSharedValue<Array<[number, number]>>([]);
    registerValue(OBSERVED_WIDTHS_REF, observedWidths);
    const ref = useAnimatedRef();

    useFrameCallback(({ timeSinceFirstFrame, timeSincePreviousFrame }) => {
      if (timeSinceFirstFrame === 0) {
        width.value = withTiming(FINAL_WIDTH, {
          easing: Easing.linear,
          duration: DURATION,
        });
      } else if (timeSinceFirstFrame !== timeSincePreviousFrame) {
        const observedWidth = measure(ref)?.width;
        observedWidths.value = [
          ...observedWidths.value,
          [
            observedWidth || 0,
            timeSinceFirstFrame - (timeSincePreviousFrame || 0),
          ],
        ];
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
    await wait(650);
    const observedWidths =
      await getSharedValue<Array<[number, number]>>(OBSERVED_WIDTHS_REF);
    // Without a sample the loop below checks nothing.
    expect(observedWidths.length > 0).toBe(true);
    observedWidths.forEach(([width, timeSinceFirstFrame]) => {
      const expectedWidth = Math.min(
        FINAL_WIDTH,
        (timeSinceFirstFrame * FINAL_WIDTH) / DURATION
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
