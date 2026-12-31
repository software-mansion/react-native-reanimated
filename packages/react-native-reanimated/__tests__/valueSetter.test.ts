import { cancelAnimation, makeMutable, withTiming } from '../src';

describe('an animation that the callback of a previous animation starts', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  test('stops when a new animation replaces the previous one', () => {
    const sharedValue = makeMutable(0);
    const callback = jest.fn();
    sharedValue.value = withTiming(100, { duration: 300 }, () => {
      sharedValue.value = withTiming(1, { duration: 900 });
    });
    jest.advanceTimersByTime(100);

    sharedValue.value = withTiming(50, { duration: 300 }, callback);
    jest.advanceTimersByTime(1000);

    expect(sharedValue.value).toBe(50);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(true);
  });

  test('stops when the new animation is already at its target', () => {
    const sharedValue = makeMutable(0);
    sharedValue.value = withTiming(100, { duration: 300 }, () => {
      sharedValue.value = withTiming(70, { duration: 300 });
    });

    sharedValue.value = withTiming(0);
    jest.advanceTimersByTime(1000);

    expect(sharedValue.value).toBe(0);
  });

  test('plays after a cancellation without a new animation', () => {
    const sharedValue = makeMutable(0);
    sharedValue.value = withTiming(100, { duration: 300 }, () => {
      sharedValue.value = withTiming(1, { duration: 300 });
    });
    jest.advanceTimersByTime(100);

    cancelAnimation(sharedValue);
    jest.advanceTimersByTime(1000);

    expect(sharedValue.value).toBe(1);
  });
});
