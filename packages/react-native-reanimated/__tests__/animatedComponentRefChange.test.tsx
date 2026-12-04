import { render } from '@testing-library/react-native';
import React, { createRef } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

describe('a ref that changes after mount', () => {
  it('View attaches the new ref and detaches the old one', () => {
    const first = createRef<View>();
    const second = createRef<View>();
    const { rerender } = render(<View ref={first} />);
    rerender(<View ref={second} />);

    expect(first.current).toBeNull();
    expect(second.current).not.toBeNull();
  });

  it('Animated.View attaches the new ref and detaches the old one', () => {
    const first = createRef<View>();
    const second = createRef<View>();
    const { rerender } = render(<Animated.View ref={first} />);
    rerender(<Animated.View ref={second} />);

    expect(first.current).toBeNull();
    expect(second.current).not.toBeNull();
  });

  it('View attaches a ref added after mount', () => {
    const ref = createRef<View>();
    const { rerender } = render(<View />);
    rerender(<View ref={ref} />);

    expect(ref.current).not.toBeNull();
  });

  it('Animated.View attaches a ref added after mount', () => {
    const ref = createRef<View>();
    const { rerender } = render(<Animated.View />);
    rerender(<Animated.View ref={ref} />);

    expect(ref.current).not.toBeNull();
  });
});
