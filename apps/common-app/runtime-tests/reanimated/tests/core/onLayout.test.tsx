import { useEffect } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useEvent,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnMain, scheduleOnUI } from 'react-native-worklets';

import {
  describe,
  expect,
  notify,
  render,
  test,
  wait,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

interface TestResult {
  height: number;
  animatedHandlerCalled: boolean;
}

const TestComponent = ({ result }: { result: TestResult }) => {
  const height = useSharedValue(styles.smallBox.height);

  const onLayout = (event: LayoutChangeEvent) => {
    result.height = event.nativeEvent.layout.height;
    if (result.height === 200) {
      notify('onLayout');
    }
  };

  const animatedStyle = useAnimatedStyle(() => {
    return { height: height.value };
  });

  useEffect(() => {
    scheduleOnUI(() => {
      height.value += 100;
    });
  }, [height]);

  const setAnimatedHandlerCalled = () => {
    result.animatedHandlerCalled = true;
    notify('animatedOnLayout');
  };

  const animatedOnLayout = useEvent(() => {
    'worklet';
    scheduleOnMain(setAnimatedHandlerCalled);
  }, ['onLayout']);

  return (
    <View onLayout={onLayout}>
      <Animated.View
        style={[styles.smallBox, animatedStyle]}
        onLayout={animatedOnLayout}
      />
    </View>
  );
};

describe('onLayout', () => {
  test('is not intercepted when there are no registered event handlers', async () => {
    const result = {} as TestResult;
    await render(<TestComponent result={result} />);
    await Promise.race([waitForNotification('onLayout'), wait(1000)]);
    expect(result.height).toBe(200);
  });

  test('is dispatched to the registered event handler', async () => {
    const result = {} as TestResult;
    await render(<TestComponent result={result} />);
    await Promise.race([waitForNotification('animatedOnLayout'), wait(1000)]);
    expect(result.animatedHandlerCalled).toBe(true);
  });
});

const styles = StyleSheet.create({
  smallBox: {
    width: 100,
    height: 100,
    backgroundColor: 'pink',
  },
});
