import React, { useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import {
  advanceAnimationTimer,
  callTracker,
  describe,
  expect,
  getTestComponent,
  getTrackerCallCount,
  mockAnimationTimer,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../../ReJest/types';

type TestCase = {
  startValue: number;
  middleValue: number;
  finalValue: number;
  animationNumber: number;
};

const COMPLETED_SEGMENTS = 'completed segments';

describe('WithSequence animation of number', () => {
  enum Component {
    ACTIVE = 'ONE',
    PASSIVE = 'TWO',
  }
  const DELAY = 25;
  const WidthComponent = ({
    startValue,
    middleValue,
    finalValue,
    animationNumber,
  }: TestCase) => {
    const leftActiveSV = useSharedValue(startValue);
    const ref = useTestRef(Component.ACTIVE);

    const animateValueFn = useCallback(
      function animateValue(finalValue: number) {
        'worklet';
        const onFinish = (finished?: boolean) => {
          if (finished) {
            callTracker(COMPLETED_SEGMENTS);
          }
        };
        switch (animationNumber) {
          case 0:
            return withDelay(
              DELAY,
              withSequence(
                withTiming(finalValue, { duration: 200 }, onFinish),
                withDelay(
                  DELAY,
                  withTiming(
                    middleValue,
                    { duration: 300, easing: Easing.exp },
                    onFinish
                  )
                ),
                withDelay(
                  DELAY,
                  withTiming(finalValue + 20, { duration: 200 }, onFinish)
                )
              )
            );
          case 1:
            return withSequence(
              withDelay(
                DELAY,
                withSpring(
                  finalValue,
                  { duration: 200, dampingRatio: 1 },
                  onFinish
                )
              ),
              withDelay(
                DELAY,
                withSpring(
                  middleValue,
                  { duration: 300, dampingRatio: 1.5 },
                  onFinish
                )
              ),
              withDelay(
                DELAY,
                withSpring(
                  finalValue + 20,
                  { duration: 200, dampingRatio: 0.9 },
                  onFinish
                )
              )
            );
          case 2:
            return withDelay(
              DELAY,
              withSequence(
                withSpring(
                  finalValue,
                  { duration: 1000, dampingRatio: 1 },
                  onFinish
                ),
                withDelay(
                  DELAY,
                  withSpring(middleValue, { duration: 1000 }, onFinish)
                ),
                withDelay(
                  DELAY,
                  withSpring(
                    finalValue + 20,
                    { duration: 1000, dampingRatio: 1 },
                    onFinish
                  )
                )
              )
            );
        }
        return 0;
      },
      [animationNumber, middleValue]
    );

    const styleActive = useAnimatedStyle(() => {
      return {
        left: animateValueFn(leftActiveSV.value),
      };
    });

    useEffect(() => {
      leftActiveSV.value = finalValue;
    }, [leftActiveSV, finalValue]);

    return (
      <View style={styles.container}>
        <Animated.View
          ref={ref}
          style={[styles.animatedBox, { backgroundColor: 'red' }, styleActive]}
        />
      </View>
    );
  };

  test.each([
    [0, -10, 100, 0],
    [0, -10, 100, 1],
    [0, -10, 100, 2],
    [100, 50, 0, 0],
    [100, 50, 0, 1],
    [0, 100, 100, 2],
    [100, 100, 0, 1],
    [75, 0, 75, 1],
    [0, 75, 0, 2],
  ])(
    'Animate ${0} → ${2} → ${1} → (${2} + 20), animation nr ${3}',
    async ([startValue, middleValue, finalValue, animationNumber]) => {
      await mockAnimationTimer({ autoAdvance: false });
      await render(
        <WidthComponent
          startValue={startValue}
          middleValue={middleValue}
          finalValue={finalValue}
          animationNumber={animationNumber}
        />
      );
      const activeComponent = getTestComponent(Component.ACTIVE);

      const margin = 30;
      const stopValues = [finalValue, middleValue, finalValue + 20];
      await waitForFrames(3);
      for (const [index, value] of stopValues.entries()) {
        await advanceAnimationTimer(DELAY);
        await advanceUntilSegmentEnds(index + 1);
        expect(await activeComponent.getAnimatedStyle('left')).toBe(
          value + margin,
          ComparisonMode.PIXEL
        );
      }
    }
  );
});

async function advanceUntilSegmentEnds(segment: number) {
  const step = 64;
  for (let elapsed = 0; elapsed <= 5000; elapsed += step) {
    const { onUI } = await getTrackerCallCount(COMPLETED_SEGMENTS);
    if (onUI === segment) {
      return;
    }
    await advanceAnimationTimer(step);
  }
  throw new Error(`Segment ${segment} did not finish in 5 seconds`);
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'column',
  },
  animatedBox: {
    width: 80,
    height: 80,
    borderRadius: 10,
    margin: 30,
  },
});
