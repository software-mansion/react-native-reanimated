import {
  Easing,
  ReduceMotion,
  withDelay,
  withSequence,
  withTiming,
} from '../src';
import type {
  EasingFunction,
  EasingFunctionFactory,
  TimingAnimation,
  WithTimingConfig,
} from '../src';

const START = 1_000;

function startTiming(
  toValue: number,
  duration: number,
  from: number,
  now = START,
  easing: EasingFunction | EasingFunctionFactory = Easing.linear
): TimingAnimation {
  const animation = withTiming(toValue, {
    duration,
    easing,
    reduceMotion: ReduceMotion.Never,
  }) as unknown as TimingAnimation;
  animation.onStart(animation, from, now, null);
  return animation;
}

describe('withTiming', () => {
  test('only the array animation keeps the callback', () => {
    const callback = jest.fn();
    const animation = withTiming(
      [10, 30],
      { duration: 100, reduceMotion: ReduceMotion.Never },
      callback
    ) as unknown as TimingAnimation;
    animation.onStart(animation, [0, 10], START, null);
    animation.onFrame(animation, START + 50);

    expect(animation.current).toEqual([5, 20]);
    expect(animation.callback).toBe(callback);
    expect(animation[0]).not.toHaveProperty('callback');
    expect(animation[1]).not.toHaveProperty('callback');
  });

  test.each([
    ['transparent', 'rgba(0, 0, 0, 0)'],
    ['#1234', 'rgba(17, 34, 51, 0.26666666666666666)'],
    ['#12ab34', 'rgba(18, 171, 52, 1)'],
  ])('keeps the color channels when starting from %s', (from, expected) => {
    const animation = withTiming('white', {
      duration: 100,
      reduceMotion: ReduceMotion.Never,
    }) as unknown as TimingAnimation;
    animation.onStart(animation, from, START, null);
    expect(animation.current).toBe(expected);
    expect(animation.onFrame(animation, START + 100)).toBe(true);
    expect(animation.current).toBe('rgba(255, 255, 255, 1)');
  });

  test('eases in and out with a quadratic function by default', () => {
    const easeInOutQuad = Easing.inOut(Easing.quad) as EasingFunction;
    const animation = withTiming(1, {
      duration: 1_000,
      reduceMotion: ReduceMotion.Never,
    }) as unknown as TimingAnimation;
    animation.onStart(animation, 0, START, null);

    for (let elapsed = 0; elapsed < 1_000; elapsed += 1) {
      animation.onFrame(animation, START + elapsed);
      expect(animation.current).toBe(easeInOutQuad(elapsed / 1_000));
    }
  });

  describe('negative runtime', () => {
    test.each([-0.1, -2.6, -5, -9, -9_000])(
      'rebases a first frame %sms before startTime and holds the start value',
      (runtime) => {
        const animation = startTiming(100, 300, 0);
        const finished = animation.onFrame(animation, START + runtime);

        expect(finished).toBe(false);
        expect(animation.current).toBe(0);
        expect(animation.startTime).toBe(START + runtime);
        expect(Number.isFinite(animation.current)).toBe(true);
      }
    );

    test('holds the start value when the animated value decreases', () => {
      const animation = startTiming(0, 300, 100);
      const finished = animation.onFrame(animation, START - 5);

      expect(finished).toBe(false);
      expect(animation.current).toBe(100);
      expect(animation.startTime).toBe(START - 5);
    });

    test('keeps the full duration measured from the frame that first progresses it', () => {
      const animation = startTiming(100, 300, 0);
      const firstFrame = START - 5;

      animation.onFrame(animation, firstFrame);

      expect(animation.onFrame(animation, firstFrame + 150)).toBe(false);
      expect(animation.current).toBe(50);
      expect(animation.startTime).toBe(firstFrame);

      expect(animation.onFrame(animation, firstFrame + 300)).toBe(true);
      expect(animation.current).toBe(100);
      expect(animation.startTime).toBe(0);
    });

    test('does not evaluate an easing that diverges below 0', () => {
      const easing = (t: number) => {
        'worklet';
        return 1000 * t;
      };
      const duration = 50;
      const runtime = -5;
      const animation = startTiming(411, duration, 0, START, easing);

      expect(animation.onFrame(animation, START + runtime)).toBe(false);
      expect(animation.current).toBe(0);
    });
  });

  describe('duration', () => {
    test.each([
      {
        runtime: 0,
        duration: 300,
        from: 0,
        to: 100,
        finished: false,
        current: 0,
      },
      {
        runtime: 150,
        duration: 300,
        from: 0,
        to: 100,
        finished: false,
        current: 50,
      },
      {
        runtime: 299,
        duration: 300,
        from: 0,
        to: 100,
        finished: false,
        current: (299 / 300) * 100,
      },
      {
        runtime: 300,
        duration: 300,
        from: 0,
        to: 100,
        finished: true,
        current: 100,
      },
      {
        runtime: 301,
        duration: 300,
        from: 0,
        to: 100,
        finished: true,
        current: 100,
      },
      {
        runtime: 0,
        duration: 0,
        from: 0,
        to: 100,
        finished: true,
        current: 100,
      },
      {
        runtime: 5,
        duration: 0,
        from: 10,
        to: 40,
        finished: true,
        current: 40,
      },
      { runtime: 0, duration: 0, from: 7, to: 7, finished: true, current: 7 },
      {
        runtime: 150,
        duration: 300,
        from: 100,
        to: 0,
        finished: false,
        current: 50,
      },
    ])(
      'runtime $runtime of duration $duration from $from to $to',
      ({ runtime, duration, from, to, finished, current }) => {
        const animation = startTiming(to, duration, from);

        expect(animation.onFrame(animation, START + runtime)).toBe(finished);
        expect(animation.current).toBeCloseTo(current);
        expect(animation.startTime).toBe(finished ? 0 : START);
        expect(Number.isFinite(animation.current)).toBe(true);
      }
    );

    test.each([-0.1, -5, -9])(
      'finishes a zero-duration animation when the first frame is %sms early',
      (runtime) => {
        const animation = startTiming(40, 0, 10);

        expect(animation.onFrame(animation, START + runtime)).toBe(true);
        expect(animation.current).toBe(40);
        expect(animation.startTime).toBe(0);
        expect(Number.isFinite(animation.current)).toBe(true);
      }
    );

    test('finishes a zero-duration animation onto the value it already holds', () => {
      const animation = startTiming(20, 0, 20);

      expect(animation.onFrame(animation, START - 5)).toBe(true);
      expect(animation.current).toBe(20);
      expect(Number.isFinite(animation.current)).toBe(true);
    });
  });

  describe('an undefined config value', () => {
    function framesOf(config: WithTimingConfig): unknown[] {
      const animation = withTiming(100, {
        reduceMotion: ReduceMotion.Never,
        ...config,
      }) as unknown as TimingAnimation;
      animation.onStart(animation, 0, START, null);
      return [0, 150, 300].map((runtime) => [
        animation.onFrame(animation, START + runtime),
        animation.current,
      ]);
    }

    test.each(['duration', 'easing'] as const)(
      'leaves the default %s in place',
      (key) => {
        expect(framesOf({ [key]: undefined })).toEqual(framesOf({}));
      }
    );
  });

  describe('a timing continued onto the same target', () => {
    test('keeps the previous timeline and still rebaselines a frame before it', () => {
      const previous = startTiming(100, 300, 0, START);
      previous.onFrame(previous, START + 100);

      const animation = withTiming(100, {
        duration: 300,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      }) as unknown as TimingAnimation;
      animation.onStart(animation, 40, START + 120, previous);

      expect(animation.startTime).toBe(START);
      expect(animation.startValue).toBe(0);

      const earlyFrame = START - 5;
      expect(animation.onFrame(animation, earlyFrame)).toBe(false);
      expect(animation.current).toBe(0);
      expect(animation.startTime).toBe(earlyFrame);
    });

    test('does not continue a finished timing, whose startTime was reset', () => {
      const previous = startTiming(100, 300, 0);
      previous.onFrame(previous, START + 300);
      expect(previous.startTime).toBe(0);

      const animation = withTiming(100, {
        duration: 300,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      }) as unknown as TimingAnimation;
      animation.onStart(animation, 25, START + 400, previous);

      expect(animation.startTime).toBe(START + 400);
      expect(animation.startValue).toBe(25);
    });
  });

  test('has no native timing description when the native layout route is off', () => {
    const animation = withTiming(100, { easing: Easing.linear });
    expect('__nativeTiming' in animation).toBe(false);
    expect('__nativeTiming' in withDelay(50, animation)).toBe(false);
  });

  test('skips native easing data when the native layout route is off', () => {
    const read = jest.fn();
    const factory = jest.fn(() => Easing.linear);
    const easing = Object.defineProperty({ factory }, 'bezier', { get: read });
    const animation = withTiming(10, { easing }) as unknown as TimingAnimation;
    expect(read).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
    animation.onStart(animation, 0, START, null);
    expect(factory).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['delay', (animation: number) => withDelay(50, animation)],
    [
      'sequence',
      (animation: number) => withSequence(animation, withTiming(20)),
    ],
  ] as const)('skips native data in a %s when the route is off', (_, wrap) => {
    const read = jest.fn();
    const animation = withTiming(10);
    Object.defineProperty(animation, '__nativeTiming', { get: read });
    wrap(animation);
    expect(read).not.toHaveBeenCalled();
  });
});
