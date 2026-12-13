import { render } from '@testing-library/react';
import { createRef } from 'react';
import type { View } from 'react-native';

import Animated from '../src';

describe('Animated component ref on web', () => {
  test('gives an object ref the DOM element and clears it on unmount', () => {
    const ref = createRef<View>();
    const { getByTestId, unmount } = render(
      <Animated.View testID="view" ref={ref} />
    );

    expect(ref.current).toBe(getByTestId('view'));

    unmount();

    expect(ref.current).toBeNull();
  });

  test('clears the old ref and sets the new one when the view is replaced', () => {
    const refA = jest.fn();
    const refB = jest.fn();
    const { getByTestId, rerender, unmount } = render(
      <Animated.View key="a" testID="view" ref={refA} />
    );
    const elementA = getByTestId('view');

    rerender(<Animated.View key="b" testID="view" ref={refB} />);
    const elementB = getByTestId('view');

    expect(elementB).not.toBe(elementA);
    expect(refA.mock.calls).toEqual([[elementA], [null]]);
    expect(refB.mock.calls).toEqual([[elementB]]);

    unmount();

    expect(refB.mock.calls).toEqual([[elementB], [null]]);
  });
});
