import { withSpring } from '../src';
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
});

describe('spring frame times', () => {
  test('ignores a frame time before the spring starts', () => {
    const spring = startSpring();
    spring.onFrame(spring, 90);
    expect(spring.current).toBeCloseTo(0);
    spring.onFrame(spring, 110);

    const control = startSpring();
    control.onFrame(control, 110);

    expect(spring.current).toBeCloseTo(control.current as number);
  });

  test.each<[string, number]>([
    ['repeated', 110],
    ['earlier', 105],
  ])('counts each interval once after %s frame times', (_, frameTime) => {
    const spring = startSpring();
    spring.onFrame(spring, 110);
    const current = spring.current as number;
    expect(current).toBeGreaterThan(0);
    spring.onFrame(spring, frameTime);
    expect(spring.current).toBeCloseTo(current);
    spring.onFrame(spring, 120);

    const control = startSpring();
    control.onFrame(control, 110);
    control.onFrame(control, 120);

    expect(spring.current).toBeCloseTo(control.current as number);
  });
});

describe('a frame time after a long interval', () => {
  test('discards the time above the 64 ms step limit', () => {
    const spring = startSpring();
    spring.onFrame(spring, 1100);
    spring.onFrame(spring, 1110);

    const control = startSpring();
    control.onFrame(control, 164);
    control.onFrame(control, 174);

    expect(spring.current).toBeCloseTo(control.current as number);
  });
});

describe('a spring that replaces a moving spring', () => {
  test.each<[string, number]>([
    ['a new target', 200],
    ['the same target', 100],
  ])(
    'counts each interval once on %s when it starts before the last frame time',
    (_, toValue) => {
      const spring = replaceMovingSpring({
        lastFrame: 110,
        start: 100,
        toValue,
      });
      const control = replaceMovingSpring({
        lastFrame: 110,
        start: 110,
        toValue,
      });
      expect(spring.current).toBeCloseTo(control.current as number, 6);
      expect(spring.velocity).toBeGreaterThan(0);
      expect(spring.velocity).toBeCloseTo(control.velocity, 6);

      spring.onFrame(spring, 120);
      control.onFrame(control, 120);

      expect(spring.current).toBeCloseTo(control.current as number, 6);
      expect(spring.velocity).toBeCloseTo(control.velocity, 6);
    }
  );

  test('counts the time from the last frame time to a later start', () => {
    const spring = replaceMovingSpring({
      lastFrame: 90,
      start: 100,
      toValue: 200,
    });
    const control = replaceMovingSpring({
      lastFrame: 90,
      start: 90,
      toValue: 200,
    });
    expect(spring.current).toBeGreaterThan(control.current as number);

    for (const frameTime of [100, 120]) {
      spring.onFrame(spring, frameTime);
      control.onFrame(control, frameTime);

      expect(spring.current).toBeCloseTo(control.current as number, 6);
    }
  });
});

function startSpring() {
  const spring = withSpring(80) as unknown as AnimationObject;
  spring.onStart(spring, 0, 100, undefined);
  spring.onFrame(spring, 100);
  return spring;
}

function replaceMovingSpring({
  lastFrame,
  start,
  toValue,
}: {
  lastFrame: number;
  start: number;
  toValue: number;
}) {
  const previous = withSpring(100) as unknown as AnimationObject;
  previous.onStart(previous, 0, 50, undefined);
  previous.onFrame(previous, lastFrame);
  const spring = withSpring(toValue) as unknown as AnimationObject;
  spring.onStart(spring, previous.current, start, previous);
  spring.onFrame(spring, start);
  return spring;
}
