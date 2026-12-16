import { act, render } from '@testing-library/react';
import { Text, TextInput } from 'react-native';

import type { SharedValue } from '../src';
import Animated, { makeMutable, useAnimatedStyle, withTiming } from '../src';

jest.useFakeTimers();

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

function runFrames() {
  act(() => {
    jest.runAllTimers();
  });
}

function InlineWidthBox({
  width,
  label,
}: {
  width: SharedValue<number> | number;
  label: string;
}) {
  return <Animated.View testID="box" aria-label={label} style={{ width }} />;
}

describe('inline shared values on web', () => {
  test('a re-render keeps the value the shared value wrote', () => {
    const width = makeMutable(100);
    const { getByTestId, rerender } = render(
      <InlineWidthBox width={width} label="a" />
    );
    width.value = 200;
    runFrames();

    rerender(<InlineWidthBox width={width} label="b" />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('200px');
  });

  test('a static value that replaces a shared value is applied', () => {
    const width = makeMutable(100);
    const { getByTestId, rerender } = render(
      <InlineWidthBox width={width} label="a" />
    );
    width.value = 200;
    runFrames();

    rerender(<InlineWidthBox width={width} label="b" />);
    rerender(<InlineWidthBox width={100} label="b" />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('100px');
  });

  test('a static top-level prop that replaces a shared value is applied', () => {
    const id = makeMutable('animated');
    function Box({ value }: { value: SharedValue<string> | string }) {
      return (
        <Animated.View
          testID="box"
          // @ts-expect-error `Animated.View` types do not accept a shared value for `id`.
          id={value}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={id} />);
    id.value = 'changed';
    runFrames();

    rerender(<Box value={id} />);
    rerender(<Box value="animated" />);
    runFrames();

    expect(getByTestId('box').id).toBe('animated');
  });

  test('a static value does not override an animated style of the same key', () => {
    const inlineWidth = makeMutable(300);
    const animatedWidth = makeMutable(300);
    function Box({ isInline }: { isInline: boolean }) {
      const animatedStyle = useAnimatedStyle(() => ({
        width: animatedWidth.value,
      }));
      return (
        <Animated.View
          testID="box"
          style={[
            { width: 100 },
            isInline ? { width: inlineWidth } : null,
            animatedStyle,
          ]}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box isInline />);
    runFrames();

    rerender(<Box isInline={false} />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('300px');
  });

  test('React keeps the element children that replace a shared value', () => {
    const text = makeMutable('animated');
    function Label({ isAnimated }: { isAnimated: boolean }) {
      return (
        <Animated.Text testID="label">
          {isAnimated ? text : <Text>static</Text>}
        </Animated.Text>
      );
    }
    const { getByTestId, rerender } = render(<Label isAnimated />);
    runFrames();

    rerender(<Label isAnimated={false} />);
    runFrames();

    expect(getByTestId('label').textContent).toBe('static');
  });

  test('a static top-level prop does not override plain animatedProps', () => {
    const id = makeMutable('animated');
    function Box({ value }: { value: SharedValue<string> | string }) {
      return (
        <Animated.View
          testID="box"
          // @ts-expect-error `Animated.View` types do not accept a shared value for `id`.
          id={value}
          animatedProps={typeof value === 'string' ? { id: 'override' } : {}}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={id} />);
    id.value = 'changed';
    runFrames();

    rerender(<Box value="fallback" />);
    runFrames();

    expect(getByTestId('box').id).toBe('override');
  });

  test('a plain animatedProps value that equals the first-render value is applied', () => {
    const hint = makeMutable('initial');
    function Input({
      value,
      label,
      animatedProps,
    }: {
      value: SharedValue<string> | string;
      label: string;
      animatedProps?: { placeholder: string };
    }) {
      return (
        <AnimatedTextInput
          testID="input"
          aria-label={label}
          // @ts-expect-error `TextInput` types do not accept a shared value for `placeholder`.
          placeholder={value}
          animatedProps={animatedProps}
        />
      );
    }
    const { getByTestId, rerender } = render(<Input value={hint} label="a" />);
    hint.value = 'changed';
    runFrames();

    rerender(<Input value={hint} label="b" />);
    rerender(
      <Input
        value="fallback"
        label="b"
        animatedProps={{ placeholder: 'initial' }}
      />
    );
    runFrames();

    expect(getByTestId('input').getAttribute('placeholder')).toBe('initial');
  });

  test('a static value does not bring back a style key React removed', () => {
    const width = makeMutable(100);
    const height = makeMutable(40);
    function Box({ isInline }: { isInline: boolean }) {
      return (
        <Animated.View
          testID="box"
          style={isInline ? { width, height } : { width: 150 }}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box isInline />);
    width.value = 200;
    height.value = 80;
    runFrames();

    rerender(<Box isInline={false} />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('150px');
    expect(getByTestId('box').style.height).toBe('');
  });

  test('a later shared value update does not write back a static value', () => {
    const width = makeMutable(100);
    const height = makeMutable(40);
    function Box({ staticHeight }: { staticHeight?: number }) {
      return (
        <Animated.View
          testID="box"
          style={{ width, height: staticHeight ?? height }}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box />);
    height.value = 80;
    runFrames();

    rerender(<Box staticHeight={40} />);
    runFrames();
    rerender(<Box staticHeight={60} />);
    width.value = 200;
    runFrames();

    expect(getByTestId('box').style.width).toBe('200px');
    expect(getByTestId('box').style.height).toBe('60px');
  });

  test('a static top-level prop does not bring back a prop React removed', () => {
    const id = makeMutable('a');
    const hint = makeMutable('initial');
    function Input({ isInline }: { isInline: boolean }) {
      return isInline ? (
        <AnimatedTextInput
          testID="input"
          // @ts-expect-error `TextInput` types do not accept a shared value for `id`.
          id={id}
          // @ts-expect-error `TextInput` types do not accept a shared value for `placeholder`.
          placeholder={hint}
        />
      ) : (
        <AnimatedTextInput testID="input" id="b" />
      );
    }
    const { getByTestId, rerender } = render(<Input isInline />);
    id.value = 'changed';
    hint.value = 'changed';
    runFrames();

    rerender(<Input isInline={false} />);
    runFrames();

    expect(getByTestId('input').id).toBe('b');
    expect(getByTestId('input').getAttribute('placeholder')).toBeNull();
  });

  test('a static value does not bring back a value React replaced', () => {
    const width = makeMutable(100);
    const height = makeMutable(40);
    function Box({ isInline }: { isInline: boolean }) {
      const animatedStyle = useAnimatedStyle(() => ({ height: height.value }));
      return (
        <Animated.View
          testID="box"
          style={
            isInline ? [{ width }, animatedStyle] : { width: 150, height: 60 }
          }
        />
      );
    }
    const { getByTestId, rerender } = render(<Box isInline />);
    width.value = 200;
    height.value = 80;
    runFrames();

    rerender(<Box isInline={false} />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('150px');
    expect(getByTestId('box').style.height).toBe('60px');
  });

  test('a static shorthand keeps the longhand next to it', () => {
    const padding = makeMutable(10);
    function Box({ isInline }: { isInline: boolean }) {
      return (
        <Animated.View
          testID="box"
          style={
            isInline
              ? { paddingHorizontal: padding }
              : { paddingHorizontal: 15, paddingLeft: 45 }
          }
        />
      );
    }
    const { getByTestId, rerender } = render(<Box isInline />);
    padding.value = 20;
    runFrames();

    rerender(<Box isInline={false} />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('45px');
    expect(getByTestId('box').style.paddingRight).toBe('15px');
  });

  test('a static shorthand leaves the longhand an animated style drives', () => {
    const padding = makeMutable(10);
    const left = makeMutable(30);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() => ({
        paddingLeft: left.value,
      }));
      return (
        <Animated.View
          testID="box"
          style={[{ paddingHorizontal: value }, animatedStyle]}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={padding} />);
    padding.value = 20;
    runFrames();
    left.value = 45;
    runFrames();

    rerender(<Box value={15} />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('45px');
    expect(getByTestId('box').style.paddingRight).toBe('15px');
  });

  test('a static shorthand leaves the logical longhand an animated style drives', () => {
    const padding = makeMutable(10);
    const start = makeMutable(30);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() => ({
        paddingStart: start.value,
      }));
      return (
        <Animated.View
          testID="box"
          style={[{ paddingHorizontal: value }, animatedStyle]}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={padding} />);
    padding.value = 20;
    runFrames();
    start.value = 45;
    runFrames();

    rerender(<Box value={15} />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('45px');
    expect(getByTestId('box').style.paddingRight).toBe('15px');
  });

  test('an undefined filter next to a replaced shared value is ignored', () => {
    const width = makeMutable(100);
    function Box({ value }: { value: SharedValue<number> | number }) {
      return (
        <Animated.View
          testID="box"
          style={{ width: value, filter: undefined }}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={width} />);
    width.value = 200;
    runFrames();

    rerender(<Box value={100} />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('100px');
  });

  test('a static shorthand leaves a longhand that an animated style starts undefined', () => {
    const padding = makeMutable(10);
    const left = makeMutable<number | undefined>(undefined);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() => ({
        paddingLeft: left.value,
      }));
      return (
        <Animated.View
          testID="box"
          style={[{ paddingInline: value }, animatedStyle]}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={padding} />);
    padding.value = 20;
    runFrames();
    left.value = 45;
    runFrames();

    rerender(<Box value={10} />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('45px');
    expect(getByTestId('box').style.paddingRight).toBe('10px');
  });

  test('a static shorthand leaves a logical longhand that an animated style starts undefined', () => {
    const padding = makeMutable(10);
    const start = makeMutable<number | undefined>(undefined);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() => ({
        paddingStart: start.value,
      }));
      return (
        <Animated.View
          testID="box"
          style={[{ paddingInline: value }, animatedStyle]}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={padding} />);
    padding.value = 20;
    runFrames();
    start.value = 45;
    runFrames();

    rerender(<Box value={10} />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('45px');
    expect(getByTestId('box').style.paddingRight).toBe('10px');
  });

  test('a shared value that animates while React replaces it does not write again', () => {
    const width = makeMutable(100);
    const { getByTestId, rerender } = render(
      <InlineWidthBox width={width} label="a" />
    );
    act(() => {
      width.value = withTiming(300, { duration: 1000 });
      jest.advanceTimersByTime(200);
    });

    rerender(<InlineWidthBox width={150} label="a" />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('150px');
  });

  test('a shared value that animates while React removes it does not write again', () => {
    const width = makeMutable(100);
    function Box({ isInline }: { isInline: boolean }) {
      return <Animated.View testID="box" style={isInline ? { width } : {}} />;
    }
    const { getByTestId, rerender } = render(<Box isInline />);
    act(() => {
      width.value = withTiming(300, { duration: 1000 });
      jest.advanceTimersByTime(200);
    });

    rerender(<Box isInline={false} />);
    runFrames();

    expect(getByTestId('box').style.width).toBe('');
  });

  test('a static shorthand leaves a longhand that an animated style adds later', () => {
    const padding = makeMutable(10);
    const left = makeMutable<number | null>(null);
    function Box({ value }: { value: SharedValue<number> | number }) {
      const animatedStyle = useAnimatedStyle(() =>
        left.value === null ? {} : { paddingLeft: left.value }
      );
      return (
        <Animated.View
          testID="box"
          style={[{ paddingHorizontal: value }, animatedStyle]}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={padding} />);
    padding.value = 20;
    runFrames();
    left.value = 45;
    runFrames();

    rerender(<Box value={10} />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('45px');
    expect(getByTestId('box').style.paddingRight).toBe('10px');
  });

  test('a static value is not overridden by an animated style that was removed', () => {
    const padding = makeMutable(10);
    const top = makeMutable(30);
    function Box({ isAnimated }: { isAnimated: boolean }) {
      const animatedStyle = useAnimatedStyle(() => ({ paddingTop: top.value }));
      return (
        <Animated.View
          testID="box"
          style={isAnimated ? [{ padding }, animatedStyle] : { padding: 16 }}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box isAnimated />);
    padding.value = 20;
    top.value = 45;
    runFrames();

    rerender(<Box isAnimated={false} />);
    runFrames();

    expect(getByTestId('box').style.paddingTop).toBe('16px');
    expect(getByTestId('box').style.paddingLeft).toBe('16px');
  });

  test('a static shorthand replaces an inline longhand', () => {
    const left = makeMutable(10);
    function Box({
      value,
      label,
    }: {
      value: SharedValue<number> | null;
      label: string;
    }) {
      return (
        <Animated.View
          testID="box"
          aria-label={label}
          style={value ? { paddingLeft: value } : { paddingHorizontal: 10 }}
        />
      );
    }
    const { getByTestId, rerender } = render(<Box value={left} label="a" />);
    rerender(<Box value={left} label="b" />);
    left.value = 40;
    runFrames();

    rerender(<Box value={null} label="b" />);
    runFrames();

    expect(getByTestId('box').style.paddingLeft).toBe('10px');
    expect(getByTestId('box').style.paddingRight).toBe('10px');
  });
});
