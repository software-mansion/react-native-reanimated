import { ReduceMotion } from '../src/commonTypes';
import type {
  ExitAnimationsValues,
  LayoutAnimationValues,
} from '../src/commonTypes';
import { Easing } from '../src/Easing';
import type { SharedTransitionContentAnimation } from '../src/layoutReanimation';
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
    const entering = create()
      .buildContentAnimation()
      ?.entering({} as LayoutAnimationValues);
    expect(entering).toMatchObject({
      initialValues: { opacity: 0 },
      animations: { opacity: { toValue: 1, config: { duration: 200 } } },
    });
  });

  test('fades in with the reduced motion setting of the transition', () => {
    const contentAnimation = SharedTransition.reduceMotion(ReduceMotion.Always)
      .animateContent()
      .buildContentAnimation();
    expect(opacityAnimation(contentAnimation)).toMatchObject({
      reduceMotion: true,
    });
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
    const contentAnimation = SharedTransition.duration(1000)
      .animateContent({ entering })
      .buildContentAnimation();
    expect(opacityAnimation(contentAnimation)).toMatchObject({
      delayMs: 50,
      animation: { toValue: 1, config: { duration: 150 } },
    });
  });

  test('keeps the reduced motion setting of the entering builder only', () => {
    const contentAnimation = SharedTransition.reduceMotion(ReduceMotion.Always)
      .animateContent({
        entering: FadeIn.delay(50).reduceMotion(ReduceMotion.Never),
      })
      .buildContentAnimation();
    expect(opacityAnimation(contentAnimation)).toMatchObject({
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
      .buildContentAnimation()
      ?.entering({ targetOriginX: 30 } as LayoutAnimationValues);
    expect(animation).toEqual({
      initialValues: { originX: -70 },
      animations: { originX: 30 },
    });
  });

  test('replaces the content config of an earlier fadeContent()', () => {
    const contentAnimation = SharedTransition.fadeContent({
      fadeOut: { end: 0.5 },
    })
      .animateContent({ entering: FadeIn })
      .buildContentAnimation();
    expect(contentAnimation?.exiting.declared).toEqual({
      delay: 0,
      duration: 300,
      fitsMove: true,
    });
  });

  test('fades out over the move without exiting', () => {
    const contentAnimation = SharedTransition.duration(400)
      .animateContent({ entering: FadeIn })
      .buildContentAnimation();
    expect(contentAnimation?.exiting).toMatchObject({
      moveDuration: 400,
      declared: { delay: 0, duration: 300, fitsMove: true },
    });
    expect(
      contentAnimation?.exiting.exit({} as ExitAnimationsValues).animations
        .opacity
    ).toMatchObject({
      toValue: 0,
      config: { easing: Easing.linear },
    });
  });
});

function opacityAnimation(
  contentAnimation: SharedTransitionContentAnimation | undefined
) {
  return contentAnimation?.entering({} as LayoutAnimationValues).animations
    .opacity;
}
