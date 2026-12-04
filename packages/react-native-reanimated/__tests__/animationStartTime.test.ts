import { Easing, withSpring, withTiming } from '../src';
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

describe('the first frame of a timing animation', () => {
  const config = { duration: 400, easing: Easing.linear };

  test('shows the full animation after a late first frame', () => {
    const timing = withTiming(100, config) as unknown as AnimationObject;
    timing.firstFrameStart = performance.now() - 600;
    timing.onStart(timing, 0, 100, undefined);
    timing.onFrame(timing, 100);

    expect(timing.onFrame(timing, 700)).toBe(false);
    expect(timing.current).toBe(0);
    expect(timing.onFrame(timing, 900)).toBe(false);
    expect(timing.current).toBe(50);
    expect(timing.onFrame(timing, 1100)).toBe(true);
  });

  test('catches up after a stall during motion', () => {
    const timing = withTiming(100, config) as unknown as AnimationObject;
    timing.firstFrameStart = performance.now() - 600;
    timing.onStart(timing, 0, 100, undefined);
    timing.onFrame(timing, 116);

    expect(timing.current).toBe(4);
    expect(timing.onFrame(timing, 716)).toBe(true);
    expect(timing.current).toBe(100);
  });

  test('counts a delivered frame at the start timestamp', () => {
    const timing = withTiming(100, config) as unknown as AnimationObject;
    timing.firstFrameStart = performance.now() - 600;
    timing.onStart(timing, 0, 100, undefined);
    timing.onFrame(timing, 100);
    timing.onFrame(timing, 100);

    expect(timing.onFrame(timing, 700)).toBe(true);
    expect(timing.current).toBe(100);
  });

  test('keeps elapsed time when continuing the same timing animation', () => {
    const previous = withTiming(100, config) as unknown as AnimationObject;
    previous.onStart(previous, 0, 100, undefined);
    previous.onFrame(previous, 116);
    const timing = withTiming(100, config) as unknown as AnimationObject;
    timing.firstFrameStart = performance.now() - 600;
    timing.onStart(timing, previous.current, 130, previous);

    expect(timing.onFrame(timing, 730)).toBe(true);
    expect(timing.current).toBe(100);
  });
});
