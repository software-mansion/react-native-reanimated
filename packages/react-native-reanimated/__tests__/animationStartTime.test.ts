import { defineAnimation, withSpring } from '../src';
import { initAnimation, startAnimation } from '../src/animation/lifecycle';
import type { AnimationObject, Timestamp } from '../src/commonTypes';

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

describe('an animation that only has onStart', () => {
  test('starts from the numeric value of a previous value with a unit', () => {
    const previousValues: unknown[] = [];
    const legacy = () =>
      defineAnimation<AnimationObject>(0, () => {
        'worklet';
        return {
          onStart: (
            animation: AnimationObject,
            value: number,
            _timestamp: Timestamp,
            previousAnimation: AnimationObject | undefined
          ) => {
            previousValues.push(previousAnimation?.current);
            animation.current = value;
          },
          onFrame: () => true,
          current: 0,
          toValue: '30px',
        } as unknown as AnimationObject;
      });
    const previous = legacy() as unknown as AnimationObject;
    previous.current = '20px';
    const animation = legacy() as unknown as AnimationObject;

    initAnimation(animation, '10px', previous);
    startAnimation(animation, 100);

    expect(previousValues).toEqual([20]);
    expect(previous.current).toBe('20px');
  });
});
