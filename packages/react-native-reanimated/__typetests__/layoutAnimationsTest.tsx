/* eslint-disable @typescript-eslint/no-unused-vars */
import React from 'react';
import { View } from 'react-native';

import Animated, {
  BounceIn,
  CurvedTransition,
  FadeIn,
  FadeInDown,
  FadeInRight,
  FadeOut,
  FadeOutDown,
  FadingTransition,
  FlipInXUp,
  JumpingTransition,
  Keyframe,
  LightSpeedInRight,
  LinearTransition,
  PinwheelIn,
  PinwheelOut,
  RollInLeft,
  RotateInDownLeft,
  SequencedTransition,
  SharedTransition,
  SlideInRight,
  StretchInX,
  ZoomIn,
  ZoomInRotate,
} from '..';

function LayoutAnimationsTest() {
  function LayoutAnimationsWithInitialValues() {
    const fadeInWithOpacity = FadeIn.withInitialValues({ opacity: 0.5 });

    const fadeOutWithOpacity = FadeOut.withInitialValues({ opacity: 0.2 });

    const fadeInRightWithOpacityAndTranslate = FadeInRight.withInitialValues({
      opacity: 0.5,
      transform: [{ translateX: 50 }],
    });

    const fadeInRightWithPercentTranslate = FadeInRight.withInitialValues({
      transform: [{ translateX: '50%' }],
    });

    const fadeInDownWithOpacityAndTranslate = FadeInDown.withInitialValues({
      opacity: 0.1,
      transform: [{ translateY: 100 }],
    });

    const fadeOutDownWithPercentTranslate = FadeOutDown.withInitialValues({
      transform: [{ translateY: '25%' }],
    });

    const bounceInWithScale = BounceIn.withInitialValues({
      transform: [{ scale: 0.25 }],
    });

    const zoomInWithScale = ZoomIn.withInitialValues({
      transform: [{ scale: 0.5 }],
    });

    const zoomInRotateWithScaleAndRotate = ZoomInRotate.withInitialValues({
      transform: [{ scale: 0 }, { rotate: '45deg' }],
    });

    const flipInXUpWithFullTransform = FlipInXUp.withInitialValues({
      transform: [
        { perspective: 1000 },
        { rotateX: '90deg' },
        { translateY: -100 },
      ],
    });

    const lightSpeedInRightWithOpacityAndTransform =
      LightSpeedInRight.withInitialValues({
        opacity: 0,
        transform: [{ translateX: 200 }, { skewX: '-45deg' }],
      });

    const pinwheelInWithOpacityAndTransform = PinwheelIn.withInitialValues({
      opacity: 0,
      transform: [{ scale: 0 }, { rotate: '5rad' }],
    });

    const rollInLeftWithTransform = RollInLeft.withInitialValues({
      transform: [{ translateX: -200 }, { rotate: '-180deg' }],
    });

    const rotateInDownLeftWithOpacityAndTransform =
      RotateInDownLeft.withInitialValues({
        opacity: 0,
        transform: [
          { rotate: '-90deg' },
          { translateX: 10 },
          { translateY: -10 },
        ],
      });

    const slideInRightWithOriginX = SlideInRight.withInitialValues({
      originX: 100,
    });

    const stretchInXWithScaleX = StretchInX.withInitialValues({
      transform: [{ scaleX: 0 }],
    });

    // Partial overrides should be allowed.
    const fadeInRightWithOnlyOpacity = FadeInRight.withInitialValues({
      opacity: 0.2,
    });

    const fadeInRightWithOnlyTransform = FadeInRight.withInitialValues({
      transform: [{ translateX: 10 }],
    });

    // Should be chainable with other modifiers.
    const fadeInChained = FadeIn.duration(300)
      .withInitialValues({ opacity: 0.2 })
      .delay(100);
  }

  function LayoutAnimationsWithInitialValuesFlatProps() {
    // New flat API — one flat prop per transform slot.
    const fadeInRightFlatTranslate = FadeInRight.withInitialValues({
      translateX: 50,
    });

    // Flat translate also accepts percentage strings.
    const fadeInRightFlatPercent = FadeInRight.withInitialValues({
      translateX: '50%',
    });

    // Can mix flat opacity with flat translate.
    const fadeInRightFlatBoth = FadeInRight.withInitialValues({
      opacity: 0.5,
      translateX: 50,
    });

    // Flat translateY.
    const fadeOutDownFlat = FadeOutDown.withInitialValues({
      translateY: 80,
    });

    // Override only one transform slot on a multi-transform animation.
    const flipInXUpFlatOnlyRotate = FlipInXUp.withInitialValues({
      rotateX: '45deg',
    });

    // Override all transforms via flat props (no transform tuple).
    const flipInXUpFlatAll = FlipInXUp.withInitialValues({
      perspective: 1000,
      rotateX: '90deg',
      translateY: -100,
    });

    // Flat props on Bounce (scale only).
    const bounceInFlat = BounceIn.withInitialValues({ scale: 0.25 });

    // Flat props on Zoom with rotate.
    const zoomInRotateFlat = ZoomInRotate.withInitialValues({
      scale: 0,
      rotate: '45deg',
    });

    // Flat props on Lightspeed.
    const lightSpeedInRightFlat = LightSpeedInRight.withInitialValues({
      opacity: 0,
      translateX: 200,
      skewX: '-45deg',
    });

    // Flat props on Pinwheel.
    const pinwheelInFlat = PinwheelIn.withInitialValues({
      opacity: 0,
      scale: 0,
      rotate: '5rad',
    });

    // Flat props on Roll.
    const rollInLeftFlat = RollInLeft.withInitialValues({
      translateX: -200,
      rotate: '-180deg',
    });

    // Flat props on Rotate.
    const rotateInDownLeftFlat = RotateInDownLeft.withInitialValues({
      opacity: 0,
      rotate: '-90deg',
      translateX: 10,
      translateY: -10,
    });

    // Flat props on Stretch.
    const stretchInXFlat = StretchInX.withInitialValues({ scaleX: 0 });
  }

  function LayoutAnimationsWithInitialValuesFlatAndTupleCombined() {
    // Both APIs should type-check simultaneously. At runtime, the flat prop
    // wins over the deprecated tuple entry at any slot where both are set.

    // Flat `opacity` alongside a tuple `transform`.
    const fadeInRightFlatOpacityPlusTuple = FadeInRight.withInitialValues({
      opacity: 0.1,
      transform: [{ translateX: 50 }],
    });

    // Flat `translateX` alongside a tuple `transform` for the same slot
    // (flat wins at runtime).
    const fadeInRightFlatPlusTupleSameSlot = FadeInRight.withInitialValues({
      translateX: 100,
      transform: [{ translateX: 50 }],
    });

    // Flat `opacity` + `translateX` + deprecated `transform` — redundant but
    // legal.
    const fadeInRightFlatAllPlusTuple = FadeInRight.withInitialValues({
      opacity: 0.1,
      translateX: 100,
      transform: [{ translateX: 50 }],
    });

    // Multi-slot: flat for one slot + tuple for the rest.
    const flipInXUpFlatRotatePlusTuple = FlipInXUp.withInitialValues({
      rotateX: '45deg',
      transform: [
        { perspective: 1000 },
        { rotateX: '90deg' },
        { translateY: -100 },
      ],
    });

    // Multi-slot: flat for all slots + tuple too.
    const flipInXUpFlatAllPlusTuple = FlipInXUp.withInitialValues({
      perspective: 750,
      rotateX: '45deg',
      translateY: -50,
      transform: [
        { perspective: 1000 },
        { rotateX: '90deg' },
        { translateY: -100 },
      ],
    });

    // Combined on Bounce.
    const bounceInFlatPlusTuple = BounceIn.withInitialValues({
      scale: 0.5,
      transform: [{ scale: 0.25 }],
    });

    // Combined on Zoom with two transform slots.
    const zoomInRotateCombined = ZoomInRotate.withInitialValues({
      scale: 0.25,
      transform: [{ scale: 0 }, { rotate: '45deg' }],
    });

    // Combined on Lightspeed.
    const lightSpeedInRightCombined = LightSpeedInRight.withInitialValues({
      opacity: 0,
      skewX: '-30deg',
      transform: [{ translateX: 200 }, { skewX: '-45deg' }],
    });

    // Combined on Pinwheel.
    const pinwheelInCombined = PinwheelIn.withInitialValues({
      opacity: 0,
      rotate: '3rad',
      transform: [{ scale: 0 }, { rotate: '5rad' }],
    });

    // Combined on Rotate (3-slot transform).
    const rotateInDownLeftCombined = RotateInDownLeft.withInitialValues({
      opacity: 0,
      translateY: -20,
      transform: [
        { rotate: '-90deg' },
        { translateX: 10 },
        { translateY: -10 },
      ],
    });

    // Combined on Roll.
    const rollInLeftCombined = RollInLeft.withInitialValues({
      rotate: '-90deg',
      transform: [{ translateX: -200 }, { rotate: '-180deg' }],
    });

    // Combined on Stretch.
    const stretchInXCombined = StretchInX.withInitialValues({
      scaleX: 0.5,
      transform: [{ scaleX: 0 }],
    });
  }

  function LayoutAnimationsWithInitialValuesFlatPropsRejectsTest() {
    FadeInRight.withInitialValues({
      // @ts-expect-error Flat `translateX` must be a number or `${number}%`, not an arbitrary string.
      translateX: 'left',
    });

    FadeInRight.withInitialValues({
      // @ts-expect-error FadeInRight has no `translateY` slot.
      translateY: 50,
    });

    ZoomInRotate.withInitialValues({
      // @ts-expect-error Flat `rotate` must be a string, not a number.
      rotate: 45,
    });

    FlipInXUp.withInitialValues({
      // @ts-expect-error Flat `perspective` must be a number, not a CSS string.
      perspective: '500px',
    });

    StretchInX.withInitialValues({
      // @ts-expect-error StretchInX uses `scaleX`, not `scale`.
      scale: 0,
    });

    SlideInRight.withInitialValues({
      // @ts-expect-error SlideInRight uses `originX`, not `originY`.
      originY: 100,
    });

    BounceIn.withInitialValues({
      // @ts-expect-error Unknown flat prop `foo`.
      foo: 1,
    });
  }

  function LayoutAnimationsWithInitialValuesRejectsTest() {
    FadeIn.withInitialValues({
      // @ts-expect-error opacity must be a number, not a string.
      opacity: 'red',
    });

    FadeIn.withInitialValues({
      // @ts-expect-error FadeIn has no transform in its initial values.
      transform: [{ translateX: 0 }],
    });

    FadeIn.withInitialValues({
      // @ts-expect-error Unknown property `color`.
      color: 'red',
    });

    FadeInRight.withInitialValues({
      transform: [
        {
          // @ts-expect-error FadeInRight expects `translateX`, not `translateY`.
          translateY: 50,
        },
      ],
    });

    FadeInRight.withInitialValues({
      transform: [
        {
          // @ts-expect-error `translateX` does not accept arbitrary strings (only number or `${number}%`).
          translateX: 'left',
        },
      ],
    });

    FlipInXUp.withInitialValues({
      // @ts-expect-error FlipInXUp expects a tuple of 3 transforms, not 2.
      transform: [{ perspective: 500 }, { rotateX: '90deg' }],
    });

    // prettier-ignore
    FlipInXUp.withInitialValues({
      transform: [
        // @ts-expect-error FlipInXUp transforms are ordered: perspective, rotateX, translateY.
        { rotateX: '90deg' }, { perspective: 500 },
        { translateY: 0 },
      ],
    });

    FlipInXUp.withInitialValues({
      transform: [
        {
          // @ts-expect-error `perspective` must be a number, not a CSS string.
          perspective: '500px',
        },
        { rotateX: '90deg' },
        { translateY: 0 },
      ],
    });

    ZoomInRotate.withInitialValues({
      transform: [
        { scale: 0 },
        {
          // @ts-expect-error `rotate` must be a string, not a number.
          rotate: 45,
        },
      ],
    });

    SlideInRight.withInitialValues({
      // @ts-expect-error SlideInRight uses `originX`, not `originY`.
      originY: 100,
    });

    StretchInX.withInitialValues({
      transform: [
        {
          // @ts-expect-error StretchInX uses `scaleX`, not `scale`.
          scale: 0,
        },
      ],
    });

    BounceIn.withInitialValues({
      transform: [
        {
          // @ts-expect-error Unknown transform key `foo`.
          foo: 1,
        },
      ],
    });
  }

  function LayoutAnimationsAssignableToEnteringExitingTest() {
    return (
      <View>
        <Animated.View
          entering={FadeInRight.withInitialValues({
            opacity: 0.1,
            transform: [{ translateX: 20 }],
          })}
          exiting={FadeOutDown.withInitialValues({
            opacity: 0,
            transform: [{ translateY: 80 }],
          })}
        />
      </View>
    );
  }

  function LayoutTransitionsRejectCustomInitialAndTargetValuesTest() {
    // @ts-expect-error Layout transitions don't support custom initial values.
    LinearTransition.withInitialValues({ originY: 420 });
    // @ts-expect-error Layout transitions don't support custom target values.
    LinearTransition.withTargetValues({ originY: 0 });

    // @ts-expect-error Layout transitions don't support custom initial values.
    SequencedTransition.withInitialValues({ originY: 420 });
    // @ts-expect-error Layout transitions don't support custom target values.
    SequencedTransition.withTargetValues({ originY: 0 });

    // @ts-expect-error Layout transitions don't support custom initial values.
    FadingTransition.withInitialValues({ originY: 420 });
    // @ts-expect-error Layout transitions don't support custom target values.
    FadingTransition.withTargetValues({ originY: 0 });

    // @ts-expect-error Layout transitions don't support custom initial values.
    JumpingTransition.withInitialValues({ originY: 420 });
    // @ts-expect-error Layout transitions don't support custom target values.
    JumpingTransition.withTargetValues({ originY: 0 });

    // @ts-expect-error Layout transitions don't support custom initial values.
    CurvedTransition.withInitialValues({ originY: 420 });
    // @ts-expect-error Layout transitions don't support custom target values.
    CurvedTransition.withTargetValues({ originY: 0 });
  }

  function StaticModifiersPreserveSubclassTest() {
    // Regression test for
    // https://github.com/software-mansion/react-native-reanimated/issues/9706.
    // Static config modifiers on `AnimationConfigBuilder` must preserve the
    // receiver subclass instead of collapsing it to `AnimationConfigBuilder`.

    // `SharedTransition.springify(...).dampingRatio(...)` must stay a
    // `SharedTransition` so it remains assignable to `sharedTransitionStyle`.
    const sharedTransition = SharedTransition.springify(400).dampingRatio(1);

    // `fadeContent` keeps the `SharedTransition` type in both chain orders.
    const fadeContentTransition = SharedTransition.fadeContent().duration(400);
    const springFadeContentTransition =
      SharedTransition.springify(400).fadeContent();
    const fadeContentWithOptions = SharedTransition.fadeContent({
      fadeOut: { end: 0.5 },
      fadeIn: { duration: 200 },
    }).springify();
    // @ts-expect-error `fadeOut.end` is a number.
    SharedTransition.fadeContent({ fadeOut: { end: '50%' } });

    // `animateContent` takes the values of the `entering` prop.
    const animateContentTransition =
      SharedTransition.animateContent().duration(400);
    const animateContentWithPreset = SharedTransition.springify(
      400
    ).animateContent({
      entering: ZoomIn.duration(200),
    });
    const animateContentWithClass = SharedTransition.animateContent({
      entering: ZoomIn,
    });
    const animateContentWithKeyframe = SharedTransition.animateContent({
      entering: new Keyframe({ 0: { opacity: 0 }, 100: { opacity: 1 } }),
    });
    const animateContentWithFunction = SharedTransition.animateContent({
      entering: () => {
        'worklet';
        return { initialValues: { opacity: 0 }, animations: {} };
      },
    });
    // @ts-expect-error `entering` takes the values of the `entering` prop.
    SharedTransition.animateContent({ entering: 'fade' });

    // `exiting` takes the values of the `exiting` prop.
    const animateContentWithExiting = SharedTransition.animateContent({
      entering: ZoomIn,
      exiting: PinwheelOut.duration(300),
    });
    const animateContentWithExitingKeyframe = SharedTransition.animateContent({
      exiting: new Keyframe({ 0: { opacity: 1 }, 100: { opacity: 0 } }),
    });
    const animateContentWithExitingFunction = SharedTransition.animateContent({
      exiting: () => {
        'worklet';
        return { initialValues: { opacity: 1 }, animations: {} };
      },
    });
    // @ts-expect-error `exiting` takes the values of the `exiting` prop.
    SharedTransition.animateContent({ exiting: 'fade' });

    // @ts-expect-error Shared transitions don't support custom initial values.
    SharedTransition.springify(400).withInitialValues({ opacity: 0 });
    // @ts-expect-error Shared transitions don't support custom target values.
    SharedTransition.springify(400).withTargetValues({ opacity: 1 });

    // Entering/exiting subclasses keep their concrete value type after a static
    // modifier, so `withInitialValues` still rejects unknown props.
    const fadeInChainedFromStaticModifier =
      FadeIn.springify().withInitialValues({ opacity: 0.2 });

    return (
      <View>
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={sharedTransition}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={fadeContentTransition}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={springFadeContentTransition}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={fadeContentWithOptions}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentTransition}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithPreset}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithFunction}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithClass}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithKeyframe}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithExiting}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithExitingKeyframe}
        />
        <Animated.View
          sharedTransitionTag="tag"
          sharedTransitionStyle={animateContentWithExitingFunction}
        />
      </View>
    );
  }

  function LayoutTransitionStaticModifiersStayConfigOnlyTest() {
    // Preserving the subclass through static modifiers must not leak
    // `withInitialValues` / `withTargetValues` onto layout transitions, which
    // extend `AnimationConfigBuilder` directly (see #9259).

    // @ts-expect-error Layout transitions don't support custom initial values.
    LinearTransition.springify().withInitialValues({ originY: 420 });
    // @ts-expect-error Layout transitions don't support custom target values.
    LinearTransition.duration(100).withTargetValues({ originY: 0 });
  }
}
