import { render, screen } from '@testing-library/react-native';

import type { SharedValue } from '../src';
import Animated, {
  makeMutable,
  useAnimatedProps,
  useAnimatedStyle,
} from '../src';
import { updatePropsOnUI, writeStaticStyle } from '../src/updateProps';

jest.mock('../src/featureFlags', () => ({
  ...jest.requireActual('../src/featureFlags'),
  getStaticFeatureFlag: (name: string) => name === 'USE_ANIMATION_BACKEND',
}));

jest.mock('../src/updateProps', () => ({
  ...jest.requireActual('../src/updateProps'),
  updatePropsOnUI: jest.fn(),
  writeStaticStyle: jest.fn(),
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
    jest.mocked(updatePropsOnUI).mockClear();
    jest.mocked(writeStaticStyle).mockClear();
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

    expect(writeStaticStyle).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { width: 100 },
      expect.anything()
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

    expect(updatePropsOnUI).toHaveBeenCalledWith(
      expect.anything(),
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

    expect(writeStaticStyle).not.toHaveBeenCalled();
  });

  test('a key that an animated style does not drive gets its static value', () => {
    const width = makeMutable(100);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const fade = useAnimatedStyle(() => ({ opacity: 1 }));
      return <Animated.View style={[{ width: value }, fade]} />;
    }
    const { rerender } = render(<Box value={width} />);

    rerender(<Box value={100} />);

    expect(writeStaticStyle).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { width: 100 },
      expect.anything()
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

    expect(writeStaticStyle).not.toHaveBeenCalled();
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

    expect(updatePropsOnUI).toHaveBeenCalledWith(
      expect.anything(),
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

    expect(writeStaticStyle).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { width: 300 },
      expect.anything()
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

    expect(writeStaticStyle).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { width: 300 },
      expect.anything()
    );
  });
});
