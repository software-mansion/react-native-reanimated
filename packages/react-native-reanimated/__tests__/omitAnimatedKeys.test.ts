import { makeMutable, withTiming } from '../src';
import type { AnimatedStyle } from '../src/commonTypes';
import type { Descriptor } from '../src/hook/commonTypes';
import type { AnimatedState } from '../src/hook/useAnimatedStyleCommon';
import { styleUpdater } from '../src/hook/useAnimatedStyleCommon';
import { omitAnimatedKeys } from '../src/updateProps/omitAnimatedKeys';

jest.useFakeTimers();

describe('keys that an animated style drives', () => {
  const updates = { width: 100 };

  function setUpStyle() {
    const state: AnimatedState = {
      last: { opacity: 1 },
      animations: {},
      isAnimationRunning: false,
      isAnimationCancelled: false,
    };
    const viewDescriptors = makeMutable<Descriptor[]>([]);
    const animationsActive = makeMutable(true);
    const run = (style: AnimatedStyle<object>) =>
      styleUpdater(viewDescriptors, () => style, state, animationsActive);
    return { state, run };
  }

  test('a returned value is driven', () => {
    const { state, run } = setUpStyle();
    run({ width: 300 });
    expect(omitAnimatedKeys(updates, [state])).toBeNull();
  });

  test('a value that the updater sets to undefined is released', () => {
    const { state, run } = setUpStyle();
    run({ width: 300 });
    run({ width: undefined });
    expect(omitAnimatedKeys(updates, [state])).toEqual(updates);
  });

  test('a value that the updater no longer returns is driven until its animation ends', () => {
    const { state, run } = setUpStyle();
    run({ width: withTiming(300, { duration: 100 }) } as AnimatedStyle<object>);
    run({
      opacity: withTiming(0, { duration: 500 }),
    } as AnimatedStyle<object>);
    expect(omitAnimatedKeys(updates, [state])).toBeNull();

    jest.advanceTimersByTime(200);
    expect(omitAnimatedKeys(updates, [state])).toEqual(updates);

    run({ width: 300 });
    expect(omitAnimatedKeys(updates, [state])).toBeNull();
  });

  test('a value whose animation ended is driven while the updater returns it', () => {
    const { state, run } = setUpStyle();
    run({ width: withTiming(300, { duration: 100 }) } as AnimatedStyle<object>);
    jest.advanceTimersByTime(200);
    expect(omitAnimatedKeys(updates, [state])).toBeNull();
  });
});
