'use strict';

import { render } from '@testing-library/react-native';
import { useRef } from 'react';

import Animated, { useAnimatedStyle, withTiming } from '..';
import { ReanimatedModule } from '../ReanimatedModule';
import type { ViewDescriptorsSet } from '../ViewDescriptorsSet';

const RED = 0xffff0000 | 0;
const INITIAL_SHADOW = '0 0 4px blue';

function LateViewWithRemovedKey() {
  const isFirstRun = useRef(true);
  const style = useAnimatedStyle(() => {
    const removed = isFirstRun.current ? { opacity: 1 } : {};
    isFirstRun.current = false;
    return { width: withTiming(200), ...removed };
  });
  simulateOtherMountedView(style);
  return <Animated.View testID="view" style={style} />;
}

function LateView({ animated }: { animated: boolean }) {
  const style = useAnimatedStyle(() => ({
    width: animated ? withTiming(200) : 200,
    backgroundColor: 'blue',
    boxShadow: INITIAL_SHADOW,
    opacity: undefined,
    borderColor: null as unknown as undefined,
  }));
  simulateOtherMountedView(style);
  return <Animated.View testID="view" style={style} />;
}

test.each([
  ['a color', true, { backgroundColor: RED }, 'rgba(255,0,0,1)'],
  ['a color reset', true, { backgroundColor: null }, 'blue'],
  ['a raw shadow', true, { boxShadow: [{ color: '#ff0000' }] }, 'blue'],
  ['a cleared opacity', true, { opacity: 0.3 }, 'blue'],
  ['a null border color', true, { borderColor: RED }, 'blue'],
  ['no animation', false, { backgroundColor: RED }, 'blue'],
])(
  'initial style of a late view with %s',
  (_, animated, displayedProps, backgroundColor) => {
    jest
      .spyOn(ReanimatedModule, 'getAnimatedProps')
      .mockReturnValue({ width: 120, ...displayedProps } as object);

    const { getByTestId } = render(<LateView animated={animated} />);

    expect(getByTestId('view').props.style).toEqual([
      {
        width: animated ? 120 : 200,
        backgroundColor,
        boxShadow: INITIAL_SHADOW,
        opacity: undefined,
        borderColor: null,
      },
    ]);
  }
);

test('a late view keeps its own value of a key that the updater no longer returns', () => {
  jest
    .spyOn(ReanimatedModule, 'getAnimatedProps')
    .mockReturnValue({ width: 120, opacity: 0.3 });

  const { getByTestId } = render(<LateViewWithRemovedKey />);

  expect(getByTestId('view').props.style).toEqual([{ width: 120, opacity: 1 }]);
});

function simulateOtherMountedView(style: object) {
  const { viewDescriptors } = style as { viewDescriptors: ViewDescriptorsSet };
  viewDescriptors.getFirstTag = () => 1;
}
