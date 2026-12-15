import {
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';
import { Button, View } from 'react-native';

import Animated, {
  getAnimatedStyle,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from '../src';
import type { StyleUpdaterContainer } from '../src/commonTypes';
import { buildWorkletsHash } from '../src/hook/useAnimatedStyleCommon';
import { worklet } from '../src/jestUtils/common';

jest.useFakeTimers();

test('keeps adapter module ID sequences distinct', () => {
  const adapter = (id: number) => {
    const fn = worklet();
    fn.__workletHash = id;
    return fn;
  };
  expect(buildWorkletsHash([adapter(1), adapter(23)])).not.toBe(
    buildWorkletsHash([adapter(12), adapter(3)])
  );
});

test('replaces a plain adapter when the updater dependencies stay the same', () => {
  const first = jest.fn();
  const second = jest.fn();
  const updater = () => ({ opacity: 1 });
  const { result, rerender } = renderHook(
    ({ adapter }) => useAnimatedProps(updater, [], adapter),
    { initialProps: { adapter: first } }
  );
  const { styleUpdaterContainer } = result.current as unknown as {
    styleUpdaterContainer: StyleUpdaterContainer;
  };
  const initialMapper = styleUpdaterContainer.current;
  rerender({ adapter: first });
  expect(styleUpdaterContainer.current).toBe(initialMapper);
  rerender({ adapter: second });
  first.mockClear();
  styleUpdaterContainer.current?.(true);
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalled();
});

describe('Tests of inline styles', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  test('useAnimatedStyle', () => {
    function UseAnimatedStyle() {
      const width = useSharedValue(100);

      const handlePress = () => {
        width.value = width.value + 50;
      };

      const animatedStyle = useAnimatedStyle(() => {
        return {
          width: width.value,
        };
      }, [width]);

      return (
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Animated.View testID="view" style={animatedStyle} />
          <Button testID="button" onPress={handlePress} title="Click me" />
        </View>
      );
    }

    render(<UseAnimatedStyle />);
    const view = screen.getByTestId('view');
    const button = screen.getByTestId('button');

    expect(getAnimatedStyle(view)).toEqual({ width: 100 });

    fireEvent.press(button);

    jest.runAllTimers();

    expect(getAnimatedStyle(view)).toEqual({ width: 150 });

    const rendered = render(<UseAnimatedStyle />).toJSON();
    expect(rendered).toMatchSnapshot();
  });

  test('useAnimatedStyle with withTiming', () => {
    function UseAnimatedStyle() {
      const width = useSharedValue(100);

      const handlePress = () => {
        width.value = withTiming(width.value + 50, { duration: 500 });
      };

      const animatedStyle = useAnimatedStyle(() => {
        return {
          width: width.value,
        };
      }, [width]);

      return (
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Animated.View testID="view" style={animatedStyle} />
          <Button testID="button" onPress={handlePress} title="Click me" />
        </View>
      );
    }

    render(<UseAnimatedStyle />);
    const view = screen.getByTestId('view');
    const button = screen.getByTestId('button');

    expect(getAnimatedStyle(view)).toEqual({ width: 100 });

    fireEvent.press(button);

    jest.runAllTimers();

    expect(getAnimatedStyle(view)).toEqual({ width: 150 });

    const rendered = render(<UseAnimatedStyle />).toJSON();
    expect(rendered).toMatchSnapshot();
  });
});
