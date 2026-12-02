import { ReduceMotion } from '../src/commonTypes';
import type { LayoutAnimationValues } from '../src/commonTypes';
import type { SharedTransitionContentFade } from '../src/layoutReanimation';
import { FadeIn, Keyframe, SharedTransition } from '../src/layoutReanimation';

jest.mock('../src/animation', () => ({
  ...jest.requireActual('../src/animation'),
  withTiming: jest.fn((toValue: unknown, config: unknown) => ({
    toValue,
    config,
  })),
  withDelay: jest.fn(
    (delayMs: number, animation: unknown, reduceMotion: ReduceMotion) => ({
      delayMs,
      animation,
      reduceMotion,
    })
  ),
}));

describe('SharedTransition.animateContent', () => {
  test.each([
    () => SharedTransition.duration(400).animateContent(),
    () => SharedTransition.animateContent({}).duration(400),
  ])('fades in over half of the transition without entering', (create) => {
    const contentFade = create().buildContentFade();
    expect(opacityAnimation(contentFade, { targetOpacity: 0.4 })).toEqual({
      toValue: 0.4,
      config: expect.objectContaining({ duration: 200 }),
    });
    expect(contentFade?.fadeOutEnd).toBe(1);
  });

  test.each([
    ['a preset', FadeIn.duration(150).delay(50)],
    [
      'a keyframe',
      new Keyframe({ 0: { opacity: 0 }, 100: { opacity: 1 } })
        .duration(150)
        .delay(50),
    ],
  ])('keeps the duration and the delay of %s', (_name, entering) => {
    const contentFade = SharedTransition.duration(1000)
      .animateContent({ entering })
      .buildContentFade();
    expect(opacityAnimation(contentFade)).toMatchObject({
      delayMs: 50,
      animation: { toValue: 1, config: { duration: 150 } },
    });
  });

  test('keeps the reduced motion setting of the entering builder only', () => {
    const contentFade = SharedTransition.reduceMotion(ReduceMotion.Always)
      .animateContent({
        entering: FadeIn.delay(50).reduceMotion(ReduceMotion.Never),
      })
      .buildContentFade();
    expect(opacityAnimation(contentFade)).toMatchObject({
      reduceMotion: ReduceMotion.Never,
    });
  });

  test('runs a custom entering function with the values of the child', () => {
    const entering = (values: { targetOriginX: number }) => {
      'worklet';
      return {
        initialValues: { originX: values.targetOriginX - 100 },
        animations: { originX: values.targetOriginX },
      };
    };
    const animation = SharedTransition.animateContent({ entering })
      .buildContentFade()
      ?.entering({ targetOriginX: 30 } as LayoutAnimationValues);
    expect(animation).toEqual({
      initialValues: { originX: -70 },
      animations: { originX: 30 },
    });
  });

  test('replaces the content config of an earlier fadeContent()', () => {
    const contentFade = SharedTransition.fadeContent({ fadeOut: { end: 0.5 } })
      .animateContent({ entering: FadeIn })
      .buildContentFade();
    expect(contentFade?.fadeOutEnd).toBe(1);
  });
});

function opacityAnimation(
  contentFade: SharedTransitionContentFade | undefined,
  values: object = {}
) {
  return contentFade?.entering(values as LayoutAnimationValues).animations
    .opacity;
}
