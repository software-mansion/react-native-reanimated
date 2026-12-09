/* eslint-disable @typescript-eslint/no-var-requires */
import type { RuntimeTestSuite } from '../types';

type Describe = (name: string, buildSuite: () => void) => void;
type TransitionValues = {
  describeTransitionValues: (run: { slowAnimations: boolean }) => void;
};
type ThrownMountItem = {
  describeThrownMountItem: (throwForm: 'fatal') => void;
};
type RetainedState = {
  describeRetainedState: () => void;
  describeRetainedStateOnLongLivedSurface: () => void;
};

export const REANIMATED_TEST_SUITES: RuntimeTestSuite[] = [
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
        // TODO: snapshots are stale - the test records 63 updates, the snapshot has 64
        // require('./tests/animations/withTiming/transformMatrices.test');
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
      require('./tests/core/useAnimatedStyle/reuseAnimatedStyle.test');
      require('./tests/core/useDerivedValue/basic.test');
      require('./tests/core/useDerivedValue/chain.test');
      require('./tests/core/useSharedValue/animationsCompilerApi.test');
      // TODO: onLayout event isn't working on Android
      // require('./tests/core/onLayout.test');
    },
  },
  {
    testSuiteName: 'props',
    importTest: () => {
      require('./tests/props/backgroundImage.test');
      require('./tests/props/syncBackToReact.test');
      require('./tests/props/boxShadow.test');
      require('./tests/props/nonLayoutPropAndRender.test');
    },
  },
  {
    testSuiteName: 'css animations',
    importTest: () => {
      require('./tests/css/animationCancellation.test');
      require('./tests/css/backgroundImage.test');
    },
  },
  {
    testSuiteName: 'css native transitions',
    importTest: () => {
      require('./tests/css/nativeTransitions.test');
    },
  },
  {
    testSuiteName: 'css native transitions in the background',
    importTest: () => {
      require('./tests/css/nativeTransitionsBackground.test');
    },
    skipByDefault: true,
  },
  {
    testSuiteName: 'css native transition values',
    importTest: () => {
      const { describeTransitionValues } =
        require('./tests/css/nativeTransitionValues.test') as TransitionValues;
      describeTransitionValues({ slowAnimations: false });
    },
  },
  {
    testSuiteName: 'css native transition values with slow animations',
    importTest: () => {
      const { describeTransitionValues } =
        require('./tests/css/nativeTransitionValues.test') as TransitionValues;
      describeTransitionValues({ slowAnimations: true });
    },
    skipByDefault: true,
  },
  {
    testSuiteName: 'utilities',
    importTest: () => {
      require('./tests/utilities/relativeCoords.test');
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
    testSuiteName: 'layout animations nested text',
    importTest: () => {
      require('./tests/layoutAnimations/nestedText.test');
    },
  },
  {
    testSuiteName: 'layout animation callback commit',
    importTest: () => {
      require('./tests/layoutAnimations/callbackCommit.test');
    },
  },
  {
    testSuiteName: 'native layout busy main thread',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutBusyMainThread.test');
    },
    skipByDefault: true,
  },
  {
    testSuiteName: 'native layout busy JS thread',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutBusyJSThread.test');
    },
    skipByDefault: true,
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
    testSuiteName: 'native layout transform',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutTransform.test');
    },
  },
  {
    testSuiteName: 'native layout operation timelines',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutOperationTimelines.test');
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
    testSuiteName: 'native layout presets',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutPresets.test');
    },
  },
  {
    testSuiteName: 'native layout sequences',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutSequences.test');
    },
  },
  {
    testSuiteName: 'native layout continuity',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutContinuity.test');
    },
  },
  {
    testSuiteName: 'native layout writers',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutWriters.test');
    },
  },
  {
    testSuiteName: 'native layout synchronous props',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutSynchronousProps.test');
    },
  },
  {
    testSuiteName: 'native layout reference',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutReference.test');
    },
  },
  {
    testSuiteName: 'native layout springs',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutSprings.test');
    },
  },
  {
    testSuiteName: 'native layout matrix',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutMatrix.test');
    },
  },
  {
    testSuiteName: 'native layout system reduce motion',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutSystemReduceMotion.test');
    },
  },
  {
    testSuiteName: 'native layout system animator scale',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutAnimatorScale.test');
    },
  },
  {
    testSuiteName: 'native layout live clock',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutLiveClock.test');
    },
    skipByDefault: true,
  },
  {
    testSuiteName: 'native layout retained state',
    importTest: () => {
      const { describeRetainedState } =
        require('./tests/layoutAnimations/nativeLayoutRetainedState.test') as RetainedState;
      describeRetainedState();
    },
  },
  {
    testSuiteName: 'native layout retained state on a long-lived surface',
    importTest: () => {
      const { describeRetainedStateOnLongLivedSurface } =
        require('./tests/layoutAnimations/nativeLayoutRetainedState.test') as RetainedState;
      describeRetainedStateOnLongLivedSurface();
    },
    skipByDefault: true,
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
    testSuiteName: 'native layout stress',
    importTest: () => {
      require('./tests/layoutAnimations/nativeLayoutStress.test');
    },
  },
  {
    testSuiteName: 'shared element transitions',
    importTest: () => {
      require('./tests/layoutAnimations/sharedTransition.test');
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
    testSuiteName: 'StrictMode',
    // TODO: fix, StrictMode support is currently broken due to our use of `findHostInstance_DEPRECATED`
    disabled: true,
    skipByDefault: true,
    importTest: () => {
      require('./tests/StrictMode/StrictMode.test');
    },
  },
  {
    testSuiteName: 'native layout fatal mount item',
    importTest: () => {
      const { describeThrownMountItem } =
        require('./tests/layoutAnimations/nativeLayoutThrownMountItem') as ThrownMountItem;
      describeThrownMountItem('fatal');
    },
    skipByDefault: true,
  },
];
