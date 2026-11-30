import { withSpring } from '../src';
import { startAnimation } from '../src/animation/lifecycle';
import type { AnimationObject } from '../src/commonTypes';

describe('setting the start time again', () => {
  test('does not advance a spring by the time before its new start', () => {
    const previous = withSpring(100) as unknown as AnimationObject;
    previous.onStart(previous, 0, 50, undefined);
    previous.onFrame(previous, 90);
    const spring = withSpring(200) as unknown as AnimationObject;
    spring.onStart(spring, previous.current, 100, previous);

    startAnimation(spring, 700);
    const current = spring.current;
    spring.onFrame(spring, 700);

    expect(spring.current).toBeCloseTo(current as number);
  });
});
