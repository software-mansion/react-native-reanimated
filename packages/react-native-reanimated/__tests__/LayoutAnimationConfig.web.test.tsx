import { act, fireEvent, render } from '@testing-library/react';
import { type ReactNode, StrictMode, useState } from 'react';
import { Button, View } from 'react-native';

import Animated, { FadeOut, LayoutAnimationConfig } from '../src';
import { LayoutAnimationType } from '../src/commonTypes';

jest.mock('../src/layoutReanimation/web', () => {
  const actual = jest.requireActual('../src/layoutReanimation/web');
  return {
    ...actual,
    startWebLayoutAnimation: jest.fn(actual.startWebLayoutAnimation),
  };
});

const { startWebLayoutAnimation }: { startWebLayoutAnimation: jest.Mock } =
  jest.requireMock('../src/layoutReanimation/web');

const exitingAnimationCount = () =>
  startWebLayoutAnimation.mock.calls.filter(
    ([, , type]) => type === LayoutAnimationType.EXITING
  ).length;

function Toggle({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(true);
  return (
    <View>
      <Button title="Toggle" onPress={() => setVisible(!visible)} />
      {visible && children}
    </View>
  );
}

const box = <Animated.View exiting={FadeOut} testID="box" />;

function unmountWith(children: ReactNode) {
  const screen = render(<Toggle>{children}</Toggle>);
  expect(screen.queryAllByTestId('box')).not.toHaveLength(0);
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
  });
}

describe('LayoutAnimationConfig on web', () => {
  beforeEach(() => {
    startWebLayoutAnimation.mockClear();
  });

  test('runs exiting animations without skipExiting', () => {
    unmountWith(<View>{box}</View>);
    expect(exitingAnimationCount()).toBe(1);
  });

  test('skips exiting animations of descendants when it unmounts', () => {
    unmountWith(
      <LayoutAnimationConfig skipExiting>
        <View>{box}</View>
      </LayoutAnimationConfig>
    );
    expect(exitingAnimationCount()).toBe(0);
  });

  test('skips the exiting animation of an animated child', () => {
    unmountWith(
      <LayoutAnimationConfig skipExiting>{box}</LayoutAnimationConfig>
    );
    expect(exitingAnimationCount()).toBe(0);
  });

  test('skips exiting animations of each of several children', () => {
    unmountWith(
      <LayoutAnimationConfig skipExiting>
        <View>{box}</View>
        <View>
          <Animated.View exiting={FadeOut} testID="box" />
        </View>
      </LayoutAnimationConfig>
    );
    expect(exitingAnimationCount()).toBe(0);
  });

  test('skips exiting animations under a child that drops its ref', () => {
    function DropsRef({ children }: { children: ReactNode }) {
      return <View>{children}</View>;
    }
    unmountWith(
      <LayoutAnimationConfig skipExiting>
        <DropsRef>{box}</DropsRef>
      </LayoutAnimationConfig>
    );
    expect(exitingAnimationCount()).toBe(0);
  });

  test.each([
    ['without StrictMode', false],
    ['with StrictMode', true],
  ])(
    'still animates children that unmount while it stays mounted (%s)',
    (_, strictMode) => {
      const tree = (
        <LayoutAnimationConfig skipExiting>
          <View>
            <Toggle>{box}</Toggle>
          </View>
        </LayoutAnimationConfig>
      );
      const screen = render(
        strictMode ? <StrictMode>{tree}</StrictMode> : tree
      );
      startWebLayoutAnimation.mockClear();
      act(() => {
        fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
      });
      expect(exitingAnimationCount()).toBe(1);
    }
  );

  test('still animates one of several children removed while it stays mounted', () => {
    function RemovesSecond() {
      const [keys, setKeys] = useState(['a', 'b']);
      return (
        <View>
          <Button title="Remove" onPress={() => setKeys(['a'])} />
          <LayoutAnimationConfig skipExiting>
            {keys.map((key) => (
              <Animated.View key={key} exiting={FadeOut} />
            ))}
          </LayoutAnimationConfig>
        </View>
      );
    }
    const screen = render(<RemovesSecond />);
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    });
    expect(exitingAnimationCount()).toBe(1);
  });

  test('does not remount children when skipExiting is set later', () => {
    const screen = render(
      <LayoutAnimationConfig>
        <View>{box}</View>
      </LayoutAnimationConfig>
    );
    screen.rerender(
      <LayoutAnimationConfig skipExiting>
        <View>{box}</View>
      </LayoutAnimationConfig>
    );
    expect(exitingAnimationCount()).toBe(0);
  });

  test('runs exiting animations with skipExiting={false}', () => {
    unmountWith(
      <LayoutAnimationConfig skipExiting={false}>
        <View>{box}</View>
      </LayoutAnimationConfig>
    );
    expect(exitingAnimationCount()).toBe(1);
  });
});
