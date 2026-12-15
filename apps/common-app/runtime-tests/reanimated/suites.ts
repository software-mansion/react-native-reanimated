/* eslint-disable @typescript-eslint/no-var-requires */
import { getStaticFeatureFlag } from 'react-native-reanimated';
import { isBundleModeEnabled } from 'react-native-worklets';

import type { RuntimeTestSuite } from '../types';

type Describe = (name: string, buildSuite: () => void) => void;

const SETTLED_PROPS_SYNC_ENABLED =
  getStaticFeatureFlag('FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS') &&
  !getStaticFeatureFlag('USE_ANIMATION_BACKEND');

const SUITES: RuntimeTestSuite[] = [
  {
    testSuiteName: 'matrixInterpolation',
    importTest: () =>
      require('./tests/animations/withTiming/transformMatrices.test'),
  },
  {
    testSuiteName: 'animations',
    importTest: () => {
      const { describe } = require('../ReJest/RuntimeTestsApi') as {
        describe: Describe;
      };
      describe('*****withTiming***** ⏰', () => {
        require('./tests/animations/withTiming/arrays.test');
        require('./tests/animations/withTiming/basic.test');
        require('./tests/animations/withTiming/objects.test');
        require('./tests/animations/withTiming/colors.test');
        // TODO: Fix this test - tag is not passed to _updateProps, so the recordAnimationUpdates function always receives tag as undefined
        // Uncomment test when fixed
        // require('./tests/animations/withTiming/easing.test');
      });
      describe('*****withSpring*****', () => {
        require('./tests/animations/withSpring/variousConfig.test');
      });
      describe('*****withDecay*****', () => {
        require('./tests/animations/withDecay/basic.test');
      });
      describe('*****withSequence*****', () => {
        require('./tests/animations/withSequence/callbackCascade.test');
        require('./tests/animations/withSequence/cancelAnimation.test');
        require('./tests/animations/withSequence/numbers.test');
        require('./tests/animations/withSequence/arrays.test');
        require('./tests/animations/withSequence/colors.test');
      });
      // TODO: Fix this test - tag is not passed to _updateProps, so the recordAnimationUpdates function always receives tag as undefined
      // Uncomment test when fixed
      // describe('*****withDelay*****', () => {
      //   require('./tests/animations/withDelay/keepSnapshot.test');
      //   require('./tests/animations/withDelay/addDelays.test');
      // });
    },
  },
  {
    testSuiteName: 'core',
    importTest: () => {
      require('./tests/core/useAnimatedRef.test');
      require('./tests/core/useAnimatedRefRetention.test');
      require('./tests/core/useAnimatedRefNewestClone.test');
      require('./tests/core/getAnimatableRef.test');
      // TODO: update expected values
      // require('./tests/core/cancelAnimation.test');
      // TODO: speed up useSharedValue tests, they have unnecessarily long delays
      require('./tests/core/useSharedValue/animationAssigning.test');
      require('./tests/core/useSharedValue/synchronization.test');
      require('./tests/core/useSharedValue/numbers.test');
      require('./tests/core/useSharedValue/arrays.test');
      require('./tests/core/useSharedValue/modify.test');
      require('./tests/core/useSharedValue/objects.test');
      require('./tests/core/useSharedValue/assigningObjects.test');
      require('./tests/core/useSharedValue/convergence.test');
      // The warnings it checks are logged only in __DEV__, and React tracks the
      // rendering component only in development builds, so Release cannot log them.
      __DEV__ && require('./tests/core/useSharedValue/accessDuringRender.test');
      require('./tests/core/useAnimatedStyle/reuseAnimatedStyle.test');
      require('./tests/core/useAnimatedStyle/sharedStyleLateMount.test');
      require('./tests/core/useDerivedValue/basic.test');
      require('./tests/core/useDerivedValue/chain.test');
      require('./tests/core/useSharedValue/animationsCompilerApi.test');
      require('./tests/core/updatesWithoutAnimation.test');
      require('./tests/core/idleFrames.test');
      require('./tests/core/mapperErrors.test');
      // TODO: onLayout event isn't working on Android
      // require('./tests/core/onLayout.test');
    },
  },
  {
    testSuiteName: 'shadow node wrapper race',
    importTest: () => require('./tests/core/shadowNodeWrapperRace.test'),
    // A stress test for TSan, which runs in the nightly full runs.
    fullRunOnly: true,
  },
  {
    testSuiteName: 'event handlers',
    importTest: () => {
      require('./tests/events/useAnimatedScrollHandlerMemo.test');
      require('./tests/events/hostReplacement.test');
      require('./tests/events/eventLayoutProps.test');
      require('./tests/events/eventDuringScreenAttach.test');
      require('./tests/events/microtasksInEventHandler.test');
      require('./tests/events/scrollDrivenStyle.test');
      require('./tests/events/composedHandlerMerging.test');
      require('./tests/events/composedHandlerConditional.test');
      require('./tests/events/composedHandlerDifferentEvents.test');
    },
  },
  {
    testSuiteName: 'props',
    importTest: () => {
      require('./tests/props/backgroundImage.test');
      if (SETTLED_PROPS_SYNC_ENABLED) {
        require('./tests/props/syncBackToReact.test');
        require('./tests/props/syncBackRerender.test');
        require('./tests/props/settledPropsSyncInterval.test');
        require('./tests/props/settledPropsLeak.test');
      }
      require('./tests/props/boxShadow.test');
      require('./tests/props/animatedText.test');
      require('./tests/props/animatedTextStyle.test');
      require('./tests/props/nonLayoutPropAndRender.test');
      require('./tests/props/mountedViewProps.test');
      require('./tests/props/setNativeProps.test');
      require('./tests/props/hostReplacement.test');
      require('./tests/props/childRenderKeepsParentProps.test');
      require('./tests/props/cssArrayKeyframes.test');
      require('./tests/props/synchronousNullProps.test');
      require('./tests/props/unmountedViewPendingUpdates.test');
      require('./tests/props/inlineStylesAndProps.test');
      require('./tests/props/rerenderAfterReactCommit.test');
    },
  },
  {
    testSuiteName: 'css animations',
    importTest: () => {
      require('./tests/css/animationCancellation.test');
      require('./tests/css/backgroundImage.test');
      require('./tests/css/logicalBorders.test');
      require('./tests/css/platformColor.test');
      require('./tests/css/transformNone.test');
      require('./tests/css/transitionOnRecycledView.test');
      require('./tests/css/transitionDelayUIJobs.test');
    },
  },
  {
    testSuiteName: 'react-freeze',
    importTest: () => {
      require('./tests/reactFreeze/propDriven.test');
      require('./tests/reactFreeze/nativeStack.test');
      require('./tests/reactFreeze/settledPropsReveal.test');
    },
  },
  {
    testSuiteName: 'css native transitions in the background',
    skipByDefault: true,
    importTest: () => {
      require('./tests/css/nativeTransitionsBackground.test');
    },
  },
  {
    testSuiteName: 'css native transitions',
    importTest: () => {
      require('./tests/css/nativeTransitions.test');
    },
  },
  {
    testSuiteName: 'utilities',
    importTest: () => {
      require('./tests/utilities/relativeCoords.test');
      require('./tests/utilities/interpolateExtrapolation.test');
    },
  },
  {
    testSuiteName: 'Activity entering animation',
    importTest: () => {
      require('./tests/layoutAnimations/activityEntering.test');
    },
  },
  {
    testSuiteName: 'entering and exiting',
    importTest: () => {
      require('./tests/layoutAnimations/entering/enteringColors.test');
      require('./tests/layoutAnimations/entering/predefinedEntering.test');
      require('./tests/layoutAnimations/exiting/predefinedExiting.test');
    },
    // TODO: Fix this test - shadowNodeWrapper is not passed to _notifyAboutProgress, so the _updateNativeSnapshot function always receives shadowNodeWrapper as undefined
    // Remove disabled and skipByDefault when fixed
    disabled: true,
    skipByDefault: true,
  },
  {
    testSuiteName: 'layout transitions',
    importTest: () => {
      const { describe } = require('../ReJest/RuntimeTestsApi') as {
        describe: Describe;
      };
      describe('Compare layout transitions with **constant view size** with snapshots', () => {
        require('./tests/layoutAnimations/layout/predefinedLayoutPosition.test');
      });
      describe('Compare predefined layout transitions including view **size changes** with snapshots', () => {
        require('./tests/layoutAnimations/layout/positionAndSize.test');
      });
      require('./tests/layoutAnimations/layout/custom.test');
    },
    // TODO: Fix this test - shadowNodeWrapper is not passed to _notifyAboutProgress, so the _updateNativeSnapshot function always receives shadowNodeWrapper as undefined
    // Remove disabled and skipByDefault when fixed
    disabled: true,
    skipByDefault: true,
  },
  {
    testSuiteName: 'layout animation updates',
    importTest: () => {
      require('./tests/layoutAnimations/layout/propUpdates.test');
    },
  },
  {
    testSuiteName: 'layout animations view flattening',
    importTest: () => {
      require('./tests/layoutAnimations/flattening.test');
    },
  },
  {
    testSuiteName: 'layout animations entering',
    importTest: () => {
      require('./tests/layoutAnimations/entering/movedBeforeFirstPaint.test');
      require('./tests/layoutAnimations/entering/userNativeID.test');
      require('./tests/layoutAnimations/startError.test');
    },
  },
  {
    testSuiteName: 'layout animations nested text',
    importTest: () => {
      require('./tests/layoutAnimations/nestedText.test');
    },
  },
  {
    testSuiteName: 'layout animations re-created views',
    importTest: () => {
      require('./tests/layoutAnimations/recreatedViews.test');
    },
  },
  {
    testSuiteName: 'layout animations hidden under LayoutAnimation',
    importTest: () => {
      require('./tests/layoutAnimations/hiddenUnderLayoutAnimation.test');
    },
  },
  {
    testSuiteName: 'layout animation callback commit',
    importTest: () => {
      require('./tests/layoutAnimations/callbackCommit.test');
    },
  },
  {
    testSuiteName: 'native layout route',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutRoute.test');
    },
  },
  {
    testSuiteName: 'native layout starts',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutStarts.test');
    },
  },
  {
    testSuiteName: 'native layout diagnostics',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutDiagnostics.test');
    },
  },
  {
    testSuiteName: 'native layout mount window',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutMountWindow.test');
    },
  },
  {
    testSuiteName: 'native layout push model',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutPushModel.test');
    },
  },
  {
    testSuiteName: 'native layout push model cases',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutPushModelCases.test');
    },
  },
  {
    testSuiteName: 'native layout push model races',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutPushModelRaces.test');
    },
  },
  {
    testSuiteName: 'native layout transform',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutTransform.test');
    },
  },
  {
    testSuiteName: 'native layout entering',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutEntering.test');
    },
  },
  {
    testSuiteName: 'native layout exiting',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutExiting.test');
    },
  },
  {
    testSuiteName: 'native layout continuity',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutContinuity.test');
    },
  },
  {
    testSuiteName: 'native layout still tracks',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutStillTracks.test');
    },
  },
  {
    testSuiteName: 'native layout writers',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutWriters.test');
    },
  },
  {
    testSuiteName: 'native layout springs',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutSprings.test');
    },
  },
  {
    testSuiteName: 'native layout lifecycle',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutLifecycle.test');
    },
  },
  {
    testSuiteName: 'native layout hidden at the create',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutHiddenAtCreate.test');
    },
  },
  {
    testSuiteName: 'shared element transitions',
    importTest: () => {
      require('./tests/layoutAnimations/sharedTransition.test');
      require('./tests/layoutAnimations/sharedTransitionCarrier.test');
      require('./tests/layoutAnimations/sharedTransitionAnimatedStyle.test');
      require('./tests/layoutAnimations/sharedTransitionCarrierRetarget.test');
      require('./tests/layoutAnimations/sharedTransitionCarrierReactProps.test');
      require('./tests/layoutAnimations/sharedTransitionMovingTarget.test');
      require('./tests/layoutAnimations/sharedTransitionGesture.test');
      require('./tests/layoutAnimations/sharedTransitionWindow.test');
      require('./tests/layoutAnimations/sharedTransitionFadeContent.test');
      require('./tests/layoutAnimations/sharedTransitionFadeProgress.test');
      require('./tests/layoutAnimations/sharedTransitionNested.test');
      require('./tests/layoutAnimations/sharedTransitionProps.test');
      require('./tests/layoutAnimations/sharedTransitionTransform.test');
      require('./tests/layoutAnimations/sharedTransitionRemoval.test');
      require('./tests/layoutAnimations/sharedTransitionRemovedTarget.test');
      require('./tests/layoutAnimations/sharedTransitionStart.test');
      require('./tests/layoutAnimations/sharedTransitionScreenSlide.test');
      require('./tests/layoutAnimations/sharedTransitionCallback.test');
    },
  },
  {
    testSuiteName: 'screen transition events',
    importTest: () => {
      require('./tests/layoutAnimations/screenTransitionEvents.test');
    },
  },
  {
    testSuiteName: 'layout animations skip exiting',
    importTest: () => {
      require('./tests/layoutAnimations/skipExiting.test');
    },
  },
  {
    testSuiteName: 'layout animations exit frames',
    importTest: () => {
      require('./tests/layoutAnimations/exiting/exitFrameProps.test');
    },
  },
  {
    testSuiteName: 'layout animations native stack removal',
    importTest: () => {
      require('./tests/layoutAnimations/nativeStackRemoval.test');
    },
  },
  {
    testSuiteName: 'layout animations with React Native LayoutAnimation',
    importTest: () => {
      require('./tests/layoutAnimations/reactNativeLayoutAnimation.test');
    },
  },
  {
    testSuiteName: 'layout animations with a deferred LayoutAnimation removal',
    importTest: () => {
      require('./tests/layoutAnimations/reactNativeLayoutAnimationRemoveOrder.test');
    },
  },
  {
    testSuiteName: 'layout animations with a LayoutAnimation update on unmount',
    importTest: () => {
      require('./tests/layoutAnimations/reactNativeLayoutAnimationUnmount.test');
    },
  },
  {
    testSuiteName: 'keyframe animations',
    importTest: () => {
      require('./tests/layoutAnimations/keyframe/basic.test');
    },
    // TODO: Fix this test - shadowNodeWrapper is not passed to _notifyAboutProgress, so the _updateNativeSnapshot function always receives shadowNodeWrapper as undefined
    // Remove disabled and skipByDefault when fixed
    disabled: true,
    skipByDefault: true,
  },
  {
    testSuiteName: 'advanced API',
    importTest: () => {
      require('./tests/advancedAPI/useFrameCallback.test');
      // TODO: investigate and fix, measure returns null sometimes
      // require('./tests/advancedAPI/measure.test');
      require('./tests/advancedAPI/staticFeatureFlags.test');
    },
  },
  {
    testSuiteName: 'animated sensor',
    importTest: () => {
      require('./tests/advancedAPI/useAnimatedSensor.test');
    },
  },
  {
    testSuiteName: 'StrictMode',
    importTest: () => {
      require('./tests/StrictMode/StrictMode.test');
    },
  },
];

// Bundle Mode and Legacy Eval differ only in how worklets are loaded, so a
// short run checks Legacy Eval in a subset of suites that load worklets in
// different ways: animations, hooks, event handlers and layout animation
// builders.
const LEGACY_EVAL_SHORT_RUN_SUITES = [
  'animations',
  'core',
  'event handlers',
  'layout animations entering',
];

export const REANIMATED_TEST_SUITES: RuntimeTestSuite[] = SUITES.map(
  (suite) => ({
    ...suite,
    fullRunOnly:
      suite.fullRunOnly ||
      (!isBundleModeEnabled() &&
        !LEGACY_EVAL_SHORT_RUN_SUITES.includes(suite.testSuiteName)),
  })
);
