import { withTiming } from '../src/animation';
import { logger } from '../src/common';
import type { ExitAnimationsValues, LayoutAnimation } from '../src/commonTypes';
import { ReduceMotion } from '../src/commonTypes';
import { Easing } from '../src/Easing';
import {
  BounceOut,
  FadeOut,
  Keyframe,
  PinwheelOut,
  SlideOutLeft,
  ZoomOut,
} from '../src/layoutReanimation';
import { buildContentExit } from '../src/layoutReanimation/contentExit';
import type { ContentExitTables } from '../src/layoutReanimation/contentExitTables';
import {
  createContentExitTableBuilder,
  GEOMETRY_SAMPLE_SIZE,
} from '../src/layoutReanimation/contentExitTables';

const DURATION = 500;

function childValues(originX: number): ExitAnimationsValues {
  return {
    currentOriginX: originX,
    currentOriginY: 20,
    currentGlobalOriginX: originX,
    currentGlobalOriginY: 20,
    currentWidth: 100,
    currentHeight: 50,
    currentBorderRadius: 0,
    windowWidth: 400,
    windowHeight: 800,
  };
}

function sample(
  exiting: Parameters<typeof buildContentExit>[0],
  originXs: number[] = [0],
  moveDuration = DURATION
): ContentExitTables {
  return createContentExitTableBuilder(buildContentExit(exiting, moveDuration))(
    originXs.map(childValues)
  );
}

function samplesOf(tables: ContentExitTables) {
  const { samples, hasGeometry } = tables.tables[0];
  const size = hasGeometry ? GEOMETRY_SAMPLE_SIZE : 1;
  return Array.from({ length: samples.length / size }, (_, index) =>
    Array.from(samples.slice(index * size, (index + 1) * size))
  );
}

function custom(layout: LayoutAnimation) {
  return () => {
    'worklet';
    return layout;
  };
}

describe('content exit timeline', () => {
  test.each([
    ['a spring', ZoomOut.springify()],
    ['a random delay', FadeOut.delay(100).randomDelay()],
  ])('runs %s as written', (_name, exiting) => {
    expect(buildContentExit(exiting, DURATION).declared).toBeUndefined();
  });

  test('does not change the builder of the user', () => {
    const exiting = FadeOut.delay(100);
    buildContentExit(exiting, DURATION);
    expect(exiting.durationV).toBeUndefined();
  });
});

describe('content exit tables', () => {
  beforeEach(() => {
    jest.spyOn(logger, 'warnOnce').mockImplementation();
    jest.spyOn(logger, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('samples a linear fade at equal steps of the move', () => {
    const tables = sample(FadeOut.easing(Easing.linear));
    const samples = samplesOf(tables);
    expect(tables.intervals).toBe(30);
    expect(tables.tables[0]).toMatchObject({
      hasGeometry: false,
      endProgress: 1,
    });
    expect(samples).toHaveLength(31);
    expect(samples[15][0]).toBeCloseTo(0.5, 8);
    expect(samples[30][0]).toBe(0);
  });

  test('keeps the delay of a fitted exit', () => {
    const samples = samplesOf(sample(FadeOut.delay(100).easing(Easing.linear)));
    expect(samples[6][0]).toBe(1);
    expect(samples[18][0]).toBeCloseTo(0.5, 8);
  });

  test.each([
    ['a short fade', FadeOut.duration(5), 2, 0.01],
    ['a duration of 0', FadeOut.duration(0), 2, 0],
  ])('ends %s at its exact time', (_name, exiting, count, endProgress) => {
    const tables = sample(exiting);
    expect(samplesOf(tables)).toHaveLength(count);
    expect(samplesOf(tables).at(-1)?.[0]).toBe(0);
    expect(tables.tables[0].endProgress).toBeCloseTo(endProgress, 8);
  });

  test.each([
    ['a segmented preset', BounceOut],
    [
      'a keyframe',
      new Keyframe({
        0: { transform: [{ scale: 1 }] },
        50: { transform: [{ scale: 2 }] },
        100: { transform: [{ scale: 0 }] },
      }),
    ],
  ])('ends %s with the move', (_name, exiting) => {
    expect(sample(exiting).tables[0].endProgress).toBe(1);
  });

  test('ends the table of a spring where the spring ends', () => {
    const tables = sample(ZoomOut.springify().duration(200), [0], 2000);
    const count = samplesOf(tables).length;
    expect(tables.tables[0].endProgress).toBe((count - 1) / tables.intervals);
    expect(tables.tables[0].endProgress).toBeLessThan(1);
  });

  test('samples the matrix of a transform', () => {
    const end = samplesOf(sample(PinwheelOut.easing(Easing.linear))).at(-1)!;
    expect(end[0]).toBe(0);
    expect(end.slice(3)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    ]);
  });

  test('samples an origin as an absolute value', () => {
    const tables = sample(SlideOutLeft.easing(Easing.linear), [30]);
    const [opacity, originX, originY] = samplesOf(tables).at(-1)!;
    expect(tables.tables[0]).toMatchObject({
      hasOriginX: true,
      hasOriginY: false,
    });
    expect(opacity).toBe(1);
    expect(originX).toBe(-400);
    expect(originY).toBe(0);
  });

  test('applies the last operation of a transform first', () => {
    const transform = [{ translateX: 10 }, { scale: 2 }];
    const tables = sample(
      custom({ initialValues: { transform }, animations: { transform } })
    );
    expect(samplesOf(tables).at(-1)?.slice(3)).toEqual([
      2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 10, 0, 0, 1,
    ]);
  });

  test.each([
    ['a percentage', [{ translateX: '50%' }]],
    ['a perspective of 0', [{ perspective: 0 }]],
    ['an angle in grad', [{ rotate: '100grad' }]],
  ])('ignores a transform with %s and warns', async (_name, transform) => {
    const tables = sample(
      custom({
        initialValues: { opacity: 1, transform },
        animations: { opacity: 0, transform },
      })
    );
    expect(tables.tables[0].hasGeometry).toBe(false);
    await Promise.resolve();
    expect(logger.warnOnce).toHaveBeenCalledWith(
      expect.stringContaining('transform has no effect'),
      0
    );
  });

  test('ends a table on the step where a custom exit ends', () => {
    const tables = sample(
      custom({
        initialValues: { opacity: 1 },
        animations: { opacity: withTiming(0, { duration: DURATION / 2 }) },
      })
    );
    const count = samplesOf(tables).length;
    expect(tables.tables[0].endProgress).toBe((count - 1) / tables.intervals);
  });

  test('ignores a transform that turns into a percentage and keeps the fade', async () => {
    const tables = sample(
      custom({
        initialValues: { opacity: 1, transform: [{ translateX: 0 }] },
        animations: {
          opacity: withTiming(0, { duration: DURATION }),
          transform: [
            { translateX: withTiming('50%', { duration: DURATION }) },
          ],
        },
      })
    );
    expect(tables.tables[0].hasGeometry).toBe(false);
    expect(samplesOf(tables).at(-1)?.[0]).toBe(0);
    await Promise.resolve();
    expect(logger.warnOnce).toHaveBeenCalledWith(
      expect.stringContaining('transform has no effect'),
      0
    );
  });

  test('cuts an exit that is longer than the move and warns', () => {
    const tables = sample(FadeOut.duration(DURATION * 2).easing(Easing.linear));
    expect(samplesOf(tables)).toHaveLength(31);
    expect(samplesOf(tables).at(-1)?.[0]).toBeCloseTo(0.5, 8);
    expect(logger.warnOnce).toHaveBeenCalledWith(
      expect.stringContaining('longer than the transition'),
      0
    );
  });

  test('warns about a delay that is not shorter than the move', () => {
    sample(FadeOut.delay(DURATION));
    expect(logger.warnOnce).toHaveBeenCalledWith(
      expect.stringContaining('does not start'),
      0
    );
  });

  test('samples at most 10 s of a move', () => {
    const tables = sample(FadeOut.easing(Easing.linear), [0], 20000);
    expect(samplesOf(tables)).toHaveLength(601);
    expect(tables.tables[0].endProgress).toBe(0.5);
    expect(logger.warnOnce).toHaveBeenCalledWith(
      expect.stringContaining('longer than the transition'),
      0
    );
  });

  test('warns that withCallback() of the exit has no effect', () => {
    buildContentExit(FadeOut.withCallback(jest.fn()), DURATION);
    expect(logger.warnOnce).toHaveBeenCalledWith(
      expect.stringContaining('withCallback()'),
      0
    );
  });

  test('shares one table between children whose exits read equal values', () => {
    expect(sample(PinwheelOut, [0, 50, 100]).tableOfChild).toEqual([0, 0, 0]);
    expect(sample(SlideOutLeft, [0, 50, 0]).tableOfChild).toEqual([0, 1, 0]);
  });

  test('gives a custom exit function one table for each child', () => {
    const exiting = custom({
      initialValues: { opacity: 1 },
      animations: { opacity: 0 },
    });
    expect(sample(exiting, [0, 0]).tableOfChild).toEqual([0, 1]);
  });

  test('gives no table to a child whose exit fails', () => {
    const exiting = (values: ExitAnimationsValues) => {
      'worklet';
      if (values.currentOriginX === 10) {
        throw new Error('[Reanimated] Broken exit.');
      }
      const opacity = values.currentOriginX === 20 ? Number.NaN : 1;
      return { initialValues: { opacity }, animations: { opacity: 0 } };
    };
    const tables = sample(exiting, [0, 10, 20, 0]);
    expect(tables.tableOfChild).toEqual([0, -1, -1, 1]);
    expect(tables.tables).toHaveLength(2);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('The child keeps its own style')
    );
  });

  test('ends the exit at the first step with reduced motion on the exit only', () => {
    const tables = sample(FadeOut.reduceMotion(ReduceMotion.Always));
    expect(samplesOf(tables)).toEqual([[1], [0]]);
    expect(tables.tables[0].endProgress).toBe(1 / tables.intervals);
  });

  test('gives no table for a move with no finite duration', () => {
    expect(sample(FadeOut, [0], Number.NaN)).toEqual({
      intervals: 1,
      tables: [],
      tableOfChild: [-1],
    });
  });
});
