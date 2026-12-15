import { View } from 'react-native';

import { withTiming } from '../src/animation';
import { layoutAnimationOf } from '../src/animationBuilder';
import type { LayoutAnimation } from '../src/commonTypes';
import { LayoutAnimationType } from '../src/commonTypes';
import AnimatedComponent from '../src/createAnimatedComponent/AnimatedComponent';
import { Easing } from '../src/Easing';
import {
  EntryExitTransition,
  FadeIn,
  Keyframe,
  LightSpeedInLeft,
  LightSpeedInRight,
  LightSpeedOutLeft,
  LightSpeedOutRight,
  LinearTransition,
} from '../src/layoutReanimation';
import { updateLayoutAnimations } from '../src/UpdateLayoutAnimations';

jest.mock('../src/UpdateLayoutAnimations', () => ({
  updateLayoutAnimations: jest.fn(),
}));
jest.mock('../src/animation', () => ({
  ...jest.requireActual<object>('../src/animation'),
  withTiming: jest.fn(() => ({})),
}));

const keyframe = () => new Keyframe({ 0: { opacity: 0 }, 100: { opacity: 1 } });

describe('frameDriven', () => {
  test.each<[string, Parameters<typeof layoutAnimationOf>[0], boolean]>([
    ['FadeIn', FadeIn, false],
    ['FadeIn.frameDriven()', FadeIn.frameDriven(), true],
    [
      'FadeIn.duration(300).frameDriven()',
      FadeIn.duration(300).frameDriven(),
      true,
    ],
    ['a Keyframe', keyframe(), false],
    ['a Keyframe with frameDriven()', keyframe().frameDriven(), true],
    ['LinearTransition.frameDriven()', LinearTransition.frameDriven(), true],
    ['LightSpeedInRight as a class', LightSpeedInRight, true],
    ['LightSpeedInLeft as an instance', LightSpeedInLeft.duration(300), true],
    ['LightSpeedOutRight', LightSpeedOutRight, true],
    ['LightSpeedOutLeft', LightSpeedOutLeft, true],
    ['EntryExitTransition', EntryExitTransition, true],
    [
      'a custom animation',
      () => ({ initialValues: {}, animations: {} }),
      false,
    ],
  ])('%s gives %s', (_, config, expected) => {
    expect(layoutAnimationOf(config).frameDriven).toBe(expected);
  });

  test.each([
    [FadeIn, false],
    [LightSpeedInRight, true],
  ])(
    'an entering animation registers with frameDriven %#',
    (entering, expected) => {
      jest.mocked(updateLayoutAnimations).mockClear();
      const component = new AnimatedComponent(View, { entering }, 'View');
      expect(updateLayoutAnimations).toHaveBeenCalledWith(
        component.reanimatedID,
        LayoutAnimationType.ENTERING,
        expect.anything(),
        expected
      );
    }
  );

  test('a Keyframe keeps its easing in a build after frameDriven()', () => {
    const quadKeyframe = new Keyframe({
      0: { opacity: 0 },
      100: { opacity: 1, easing: Easing.quad },
    });
    const easingOfBuild = () => {
      jest.mocked(withTiming).mockClear();
      (layoutAnimationOf(quadKeyframe).animation as () => LayoutAnimation)();
      return jest.mocked(withTiming).mock.lastCall?.[1]?.easing;
    };
    expect(easingOfBuild()).toBe(Easing.quad);
    quadKeyframe.frameDriven();
    expect(easingOfBuild()).toBe(Easing.quad);
  });

  test('a second frameDriven() keeps the Keyframe build', () => {
    const frameDrivenKeyframe = keyframe().frameDriven();
    const firstBuild = layoutAnimationOf(frameDrivenKeyframe).animation;
    frameDrivenKeyframe.frameDriven();
    expect(layoutAnimationOf(frameDrivenKeyframe).animation).toBe(firstBuild);
  });
});
