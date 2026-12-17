import { act, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import type { SharedValue } from '../src';
import Animated, {
  makeMutable,
  useAnimatedProps,
  useAnimatedStyle,
} from '../src';
import * as mappers from '../src/mappers';
import type { omitAnimatedKeys } from '../src/updateProps/omitAnimatedKeys';

const mockWriteProps = jest.fn();

jest.mock('../src/featureFlags', () => ({
  ...jest.requireActual('../src/featureFlags'),
  getStaticFeatureFlag: (name: string) => name === 'USE_ANIMATION_BACKEND',
}));

jest.mock('../src/updateProps', () => ({
  ...jest.requireActual('../src/updateProps'),
  updatePropsOnUI: (
    _viewDescriptors: unknown,
    updates: Record<string, unknown>,
    isAnimatedProps = false,
    animatedStates: { last: Record<string, unknown> }[] = []
  ) => {
    const { omitAnimatedKeys: omit } = jest.requireActual<{
      omitAnimatedKeys: typeof omitAnimatedKeys;
    }>('../src/updateProps/omitAnimatedKeys');
    const written = omit(updates, animatedStates);
    if (written) {
      mockWriteProps(written, isAnimatedProps);
    }
  },
}));

jest.useFakeTimers();

function InlineWidthBox({
  width,
  label,
}: {
  width: SharedValue<number> | number;
  label: string;
}) {
  return <Animated.View testID={label} style={{ width }} />;
}

describe('inline shared values with the animation backend', () => {
  beforeEach(() => {
    mockWriteProps.mockClear();
  });

  test('a re-render renders the first-render value', () => {
    const width = makeMutable(100);
    const { rerender } = render(<InlineWidthBox width={width} label="a" />);
    width.value = 200;
    jest.runAllTimers();

    rerender(<InlineWidthBox width={width} label="b" />);

    expect(screen.getByTestId('b')).toHaveStyle({ width: 100 });
  });

  test('each style entry keeps its own first-render value', () => {
    const first = makeMutable(100);
    const second = makeMutable(200);
    function TwoInlineWidths({ label }: { label: string }) {
      return (
        <Animated.View
          testID={label}
          style={[{ width: first }, { width: second }]}
        />
      );
    }

    const { rerender } = render(<TwoInlineWidths label="a" />);
    rerender(<TwoInlineWidths label="b" />);

    expect(screen.getByTestId('b').props.style).toEqual([
      { width: 100 },
      { width: 200 },
    ]);
  });

  test('a static value that replaces a shared value is written', () => {
    const width = makeMutable(100);
    const { rerender } = render(<InlineWidthBox width={width} label="a" />);

    rerender(<InlineWidthBox width={100} label="a" />);

    expect(mockWriteProps).toHaveBeenCalledWith(
      {
        width: 100,
      },
      false
    );
  });

  test('a plain animatedProps value that replaces a shared value is written', () => {
    const label = makeMutable('initial');
    function Box({
      value,
      animatedProps,
    }: {
      value: SharedValue<string> | string;
      animatedProps?: { accessibilityLabel: string };
    }) {
      return (
        <Animated.View
          accessibilityLabel={value}
          animatedProps={animatedProps}
        />
      );
    }
    const { rerender } = render(<Box value={label} />);

    rerender(
      <Box value="fallback" animatedProps={{ accessibilityLabel: 'initial' }} />
    );

    expect(mockWriteProps).toHaveBeenCalledWith(
      { accessibilityLabel: 'initial' },
      true
    );
  });

  test('a key that an animated style drives gets no static value', () => {
    const width = makeMutable(100);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() => ({ width: 300 }));
      return <Animated.View style={[{ width: value }, animatedStyle]} />;
    }
    const { rerender } = render(<Box value={width} />);

    rerender(<Box value={100} />);

    expect(mockWriteProps).not.toHaveBeenCalled();
  });

  test('a key that an animated style does not drive gets its static value', () => {
    const width = makeMutable(100);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const fade = useAnimatedStyle(() => ({ opacity: 1 }));
      return <Animated.View style={[{ width: value }, fade]} />;
    }
    const { rerender } = render(<Box value={width} />);

    rerender(<Box value={100} />);

    expect(mockWriteProps).toHaveBeenCalledWith(
      {
        width: 100,
      },
      false
    );
  });

  test('a style key that animated props drive gets no static value', () => {
    const opacity = makeMutable(1);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedProps = useAnimatedProps(() => ({ opacity: 0.5 }));
      return (
        <Animated.View
          style={{ opacity: value }}
          animatedProps={animatedProps}
        />
      );
    }
    const { rerender } = render(<Box value={opacity} />);

    rerender(<Box value={1} />);

    expect(mockWriteProps).not.toHaveBeenCalled();
  });

  test('a prop that animated props do not drive gets its static value', () => {
    const label = makeMutable('initial');
    function Box({ value }: { value: SharedValue<string> | string }) {
      const animatedProps = useAnimatedProps(() => ({ accessible: true }));
      return (
        <Animated.View
          accessibilityLabel={value}
          animatedProps={animatedProps}
        />
      );
    }
    const { rerender } = render(<Box value={label} />);

    rerender(<Box value="initial" />);

    expect(mockWriteProps).toHaveBeenCalledWith(
      { accessibilityLabel: 'initial' },
      true
    );
  });

  test('a pseudo selector value that replaces a shared value is written as its default', () => {
    const width = makeMutable(100);
    function Box({
      value,
    }: {
      value: SharedValue<number> | { default: number; ':active': number };
    }) {
      return <Animated.View style={{ width: value }} />;
    }
    const { rerender } = render(<Box value={width} />);

    rerender(<Box value={{ default: 300, ':active': 400 }} />);

    expect(mockWriteProps).toHaveBeenCalledWith(
      {
        width: 300,
      },
      false
    );
  });

  test('a plain animatedProps style takes the place of the static style', () => {
    const width = makeMutable(100);
    function Box({ isInline }: { isInline: boolean }) {
      return isInline ? (
        <Animated.View style={{ width }} />
      ) : (
        <Animated.View
          style={{ width: 100, height: 50 }}
          animatedProps={{ style: { width: 300 } }}
        />
      );
    }
    const { rerender } = render(<Box isInline />);

    rerender(<Box isInline={false} />);

    expect(mockWriteProps).toHaveBeenCalledWith(
      {
        width: 300,
      },
      false
    );
  });

  test('a key that an animated style adds after mount gets no static value', () => {
    const isWide = makeMutable(false);
    const width = makeMutable(100);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() =>
        isWide.value ? { opacity: 1, width: 300 } : { opacity: 1 }
      );
      return <Animated.View style={[{ width: value }, animatedStyle]} />;
    }
    const { rerender } = render(<Box value={width} />);
    act(() => {
      isWide.value = true;
      jest.runAllTimers();
    });

    rerender(<Box value={100} />);

    expect(mockWriteProps).not.toHaveBeenCalled();
  });

  test('a key that animated props add after mount gets no static value', () => {
    const isLabelled = makeMutable(false);
    const label = makeMutable('initial');
    function Box({ value }: { value: SharedValue<string> | string }) {
      const animatedProps = useAnimatedProps(() =>
        isLabelled.value
          ? { accessible: true, accessibilityLabel: 'animated' }
          : { accessible: true }
      );
      return (
        <Animated.View
          accessibilityLabel={value}
          animatedProps={animatedProps}
        />
      );
    }
    const { rerender } = render(<Box value={label} />);
    act(() => {
      isLabelled.value = true;
      jest.runAllTimers();
    });

    rerender(<Box value="initial" />);

    expect(mockWriteProps).not.toHaveBeenCalled();
  });

  test.each([
    ['an object', { disabled: false }, { disabled: true }],
    ['an array', [{ name: 'activate' }], [{ name: 'longpress' }]],
  ])(
    '%s that replaces a shared value is written',
    (_description, initial, changed) => {
      const shared = makeMutable<unknown>(initial);
      const StructuredPropView = Animated.View as unknown as (props: {
        structured: unknown;
      }) => ReactNode;
      const { rerender } = render(<StructuredPropView structured={shared} />);
      shared.value = changed;

      rerender(<StructuredPropView structured={initial} />);

      expect(mockWriteProps).toHaveBeenCalledWith(
        { structured: initial },
        true
      );
    }
  );

  test.each([
    ['a function', () => undefined],
    ['an object with a function', { onPress: () => undefined }],
    ['a React element', <Text key="element">text</Text>],
    ['an array with a React element', [<Text key="element">text</Text>]],
  ])(
    '%s that replaces a shared value is not written',
    (_description, value) => {
      const shared = makeMutable<unknown>(null);
      const StructuredPropView = Animated.View as unknown as (props: {
        structured: unknown;
      }) => ReactNode;
      const { rerender } = render(<StructuredPropView structured={shared} />);

      rerender(<StructuredPropView structured={value} />);

      expect(mockWriteProps).not.toHaveBeenCalled();
    }
  );

  test('a cyclic object that replaces a shared value is not written', () => {
    const cyclicObject: Record<string, unknown> = {};
    cyclicObject.self = { nested: [cyclicObject] };
    const shared = makeMutable<unknown>(null);
    const StructuredPropView = Animated.View as unknown as (props: {
      structured: unknown;
    }) => ReactNode;
    const { rerender } = render(<StructuredPropView structured={shared} />);

    rerender(<StructuredPropView structured={cyclicObject} />);

    expect(mockWriteProps).not.toHaveBeenCalled();
  });

  test('an object that holds the same object twice is written', () => {
    const point = { x: 1 };
    const shared = makeMutable<unknown>(null);
    const StructuredPropView = Animated.View as unknown as (props: {
      structured: unknown;
    }) => ReactNode;
    const { rerender } = render(<StructuredPropView structured={shared} />);

    rerender(<StructuredPropView structured={{ from: point, to: point }} />);

    expect(mockWriteProps).toHaveBeenCalledWith(
      { structured: { from: point, to: point } },
      true
    );
  });

  test('shared values keep their first-render values when style entries move', () => {
    const opacity = makeMutable(0.5);
    const width = makeMutable(100);
    function Box({ isReversed }: { isReversed: boolean }) {
      const entries = [{ opacity }, { width }];
      return (
        <Animated.View
          testID="box"
          style={isReversed ? entries.reverse() : entries}
        />
      );
    }
    const { rerender } = render(<Box isReversed={false} />);

    rerender(<Box isReversed />);

    expect(screen.getByTestId('box').props.style).toEqual([
      { width: 100 },
      { opacity: 0.5 },
    ]);
  });

  test('a transform keeps its first-render value when its style entry moves', () => {
    const translateX = makeMutable(10);
    function Box({ isReversed }: { isReversed: boolean }) {
      const entries = [
        { height: 50 },
        { transform: [{ translateX }, { scale: 2 }] },
      ];
      return (
        <Animated.View
          testID="box"
          style={isReversed ? entries.reverse() : entries}
        />
      );
    }
    const { rerender } = render(<Box isReversed={false} />);
    translateX.value = 20;

    rerender(<Box isReversed />);

    expect(screen.getByTestId('box').props.style).toEqual([
      { transform: [{ translateX: 10 }, { scale: 2 }] },
      { height: 50 },
    ]);
  });

  test('a shared value that replaces another one renders the value React already has', () => {
    const first = makeMutable(100);
    const second = makeMutable(200);
    const { rerender } = render(<InlineWidthBox width={first} label="box" />);

    rerender(<InlineWidthBox width={second} label="box" />);

    expect(screen.getByTestId('box').props.style).toEqual([{ width: 100 }]);
  });

  test('moved style entries get their current values again', () => {
    const opacity = makeMutable(0.5);
    const width = makeMutable(100);
    function Box({ isReversed }: { isReversed: boolean }) {
      const entries = [{ opacity }, { width }];
      return <Animated.View style={isReversed ? entries.reverse() : entries} />;
    }
    const { rerender } = render(<Box isReversed={false} />);
    const startMapper = jest.spyOn(mappers, 'startMapper');

    rerender(<Box isReversed={false} />);
    expect(startMapper).not.toHaveBeenCalled();

    rerender(<Box isReversed />);
    expect(startMapper).toHaveBeenCalledTimes(1);

    startMapper.mockRestore();
  });
});
