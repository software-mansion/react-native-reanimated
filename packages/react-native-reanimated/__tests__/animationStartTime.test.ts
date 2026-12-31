import { Easing, ReduceMotion, withSpring, withTiming } from '../src';
import type { AnimatableValue, AnimationObject } from '../src/commonTypes';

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

  test('moves the clock of each value type, also when the type changes between starts', () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const cases: [AnimatableValue, AnimatableValue][] = [
      [0, 20],
      ['15deg', '45deg'],
      ['#0246ac', '#e1940b'],
      [
        [5, 6],
        [7, 9],
      ],
      [
        { x: 0, y: 1 },
        { x: 12, y: 2 },
      ],
      [
        { color: '#0246ac', rotation: '15deg', vector: [5, 6] },
        { color: '#e1940b', rotation: '45deg', vector: [7, 9] },
      ],
      [identity, identity.map((x, i) => (i === 12 ? 24 : x))],
    ];
    const config = {
      duration: 100,
      easing: Easing.linear,
      reduceMotion: ReduceMotion.Never,
    };
    const reusable = withTiming(0, config) as unknown as AnimationObject;
    for (let pass = 0; pass < 2; pass++) {
      for (const [from, to] of cases) {
        const fresh = withTiming(to, config) as unknown as AnimationObject;
        reusable.current = to;
        reusable.toValue = to;
        reusable.onStart(reusable, from, 100, undefined);
        reusable.setStartTime!(reusable, 600);
        fresh.onStart(fresh, from, 600, undefined);
        for (const time of [600, 650, 700]) {
          expect(reusable.onFrame(reusable, time)).toBe(
            fresh.onFrame(fresh, time)
          );
          expect(reusable.current).toEqual(fresh.current);
        }
      }
    }
  });
});
