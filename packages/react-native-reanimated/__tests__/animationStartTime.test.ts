import { Easing, withDelay, withSpring, withTiming } from '../src';
import type { AnimationObject } from '../src/commonTypes';

describe('setting the start time again', () => {
  test('does not advance a spring by the time before its new start', () => {
    const previous = withSpring(100) as unknown as AnimationObject;
    previous.onStart(previous, 0, 50, undefined);
    previous.onFrame(previous, 90);
    const spring = withSpring(200) as unknown as AnimationObject;
    spring.onStart(spring, previous.current, 100, previous);

    spring.setStartTime!(spring, 700);
    const current = spring.current;
    spring.onFrame(spring, 700);

    expect(spring.current).toBeCloseTo(current as number);
  });

  test('a delay that starts again over itself keeps the clock of the animation it waits on', () => {
    const previous = withTiming(1, {
      duration: 1000,
      easing: Easing.linear,
    }) as unknown as AnimationObject;
    previous.onStart(previous, 0, 100, undefined);
    previous.onFrame(previous, 200);
    const delay = withDelay(500, withTiming(2)) as unknown as AnimationObject;
    delay.onStart(delay, previous.current, 200, previous);
    delay.setStartTime!(delay, 400);
    delay.onFrame(delay, 450);
    expect(delay.current).toBeCloseTo(0.15);

    delay.onStart(delay, delay.current, 460, delay);
    delay.onFrame(delay, 460);

    expect(delay.current).toBeCloseTo(0.16);
  });

  test('a delay that starts over another animation reads the current clock', () => {
    const first = withTiming(1, {
      duration: 1000,
      easing: Easing.linear,
    }) as unknown as AnimationObject;
    first.onStart(first, 0, 100, undefined);
    const delay = withDelay(500, withTiming(2)) as unknown as AnimationObject;
    delay.onStart(delay, 0, 100, first);
    delay.setStartTime!(delay, 300);
    const second = withTiming(1, {
      duration: 1000,
      easing: Easing.linear,
    }) as unknown as AnimationObject;
    second.onStart(second, 0, 400, undefined);

    delay.onStart(delay, 0, 400, second);
    delay.onFrame(delay, 500);

    expect(delay.current).toBeCloseTo(0.1);
  });
});
