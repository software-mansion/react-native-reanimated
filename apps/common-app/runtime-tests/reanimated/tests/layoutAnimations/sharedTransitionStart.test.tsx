import {
  createNavigationContainerRef,
  NavigationContainer,
  useIsFocused,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { ComponentRef, ComponentType } from 'react';
import { useLayoutEffect } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import type {
  AnimatedRef,
  CustomSharedTransitionAnimation,
  LayoutAnimationType,
} from 'react-native-reanimated';
import Animated, {
  Easing,
  makeMutable,
  measure,
  SharedTransition,
  SharedTransitionBoundary,
  useAnimatedRef,
  withTiming,
} from 'react-native-reanimated';
import type { ScreenStackProps } from 'react-native-screens';
import { Screen, ScreenContainer, ScreenStack } from 'react-native-screens';

import RuntimeTestObserver from '../../../ReJest/native/NativeRuntimeTestObserver';
import {
  advanceAnimationTimer,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  mockAnimationTimer,
  notify,
  render,
  test,
  useTestRef,
  wait,
  waitForFrames,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';

const DURATION = 1000;
const STACK_READY = 'startStackReady';
const FORWARD_FINISHED = 'startForwardFinished';
const TARGET_WINDOW_WAIT = 500;

const forwardFinishTime = makeMutable(0);

const linearTransition = SharedTransition.duration(DURATION)
  .easing(Easing.linear)
  .withCallback((finished) => {
    'worklet';
    if (finished) {
      forwardFinishTime.value = performance.now();
      notify(FORWARD_FINISHED);
    }
  });

type Routes = { First: undefined; Second: undefined; Third: undefined };
const Stack = createNativeStackNavigator<Routes>();
const navigation = createNavigationContainerRef<Routes>();
const NativeScreenStack: ComponentType<Omit<ScreenStackProps, 'ref'>> =
  ScreenStack;

const boxRefs: Record<string, AnimatedRef<Animated.View>> = {};

function StackBox({
  name,
  style,
  transition = linearTransition,
}: {
  name: string;
  style: StyleProp<ViewStyle>;
  transition?: SharedTransition;
}) {
  const ref = useAnimatedRef<Animated.View>();
  boxRefs[name] = ref;
  const isFocused = useIsFocused();
  return (
    <SharedTransitionBoundary isActive={isFocused}>
      <View collapsable={false} style={styles.content}>
        <Animated.View
          ref={ref}
          sharedTransitionTag="newScreen"
          sharedTransitionStyle={transition}
          style={style}
        />
      </View>
    </SharedTransitionBoundary>
  );
}

function FirstScreen() {
  return <StackBox name="first" style={styles.firstBox} />;
}

function SecondScreen() {
  return <StackBox name="second" style={styles.secondBox} />;
}

function ThirdScreen() {
  return <StackBox name="third" style={styles.thirdBox} />;
}

function StackWithHeader({ modal = false }: { modal?: boolean }) {
  return (
    <View style={styles.root}>
      <NavigationContainer ref={navigation} onReady={() => notify(STACK_READY)}>
        <Stack.Navigator>
          <Stack.Screen name="First" component={FirstScreen} />
          <Stack.Screen
            name="Second"
            component={SecondScreen}
            options={{ presentation: modal ? 'modal' : 'card' }}
          />
          <Stack.Screen name="Third" component={ThirdScreen} />
        </Stack.Navigator>
      </NavigationContainer>
    </View>
  );
}

const customSheetAnimation: CustomSharedTransitionAnimation = (values) => {
  'worklet';
  return {
    originX: withTiming(values.targetOriginX, { duration: DURATION }),
    originY: withTiming(values.targetOriginY, { duration: DURATION }),
    width: withTiming(values.targetWidth, { duration: DURATION }),
    height: withTiming(values.targetHeight, { duration: DURATION }),
    transform: [
      {
        matrix: withTiming(values.targetTransformMatrix, {
          duration: DURATION,
        }),
      },
    ],
  };
};

// A custom animation keeps the snapshot of its target, so its start waits for the window.
const snapshotTransition = SharedTransition.custom(
  customSheetAnimation
).withCallback((finished) => {
  'worklet';
  if (finished) {
    notify(FORWARD_FINISHED);
  }
});

const sheetTargetTransition = SharedTransition.duration(DURATION).easing(
  Easing.linear
);

let sheetTestId = 0;

function StackWithSheet({
  animated,
  transition,
  dismissed,
  phase,
}: {
  animated: boolean;
  transition: SharedTransition;
  dismissed: string;
  phase: 'source' | 'sheet' | 'closed';
}) {
  const isSheetOpen = phase === 'sheet';
  const sourceRef = useTestRef('sheetSource');
  return (
    <View style={styles.root}>
      <NativeScreenStack
        style={{ flex: 1 }}
        onFinishTransitioning={() => {
          if (phase === 'closed') notify(dismissed);
        }}>
        <Screen
          isNativeStack
          activityState={2}
          style={{ flex: 1 }}
          onAppear={() => notify(STACK_READY)}>
          <SharedTransitionBoundary isActive={!isSheetOpen}>
            <View collapsable={false} style={styles.content}>
              <Animated.View
                ref={sourceRef}
                sharedTransitionTag="newScreen"
                sharedTransitionStyle={transition}
                style={styles.sheetSource}
              />
            </View>
          </SharedTransitionBoundary>
        </Screen>
        {isSheetOpen && (
          <Screen
            isNativeStack
            activityState={2}
            style={{ flex: 1 }}
            stackPresentation="formSheet"
            stackAnimation={animated ? 'default' : 'none'}
            sheetAllowedDetents={[0.72, 1]}>
            <SharedTransitionBoundary isActive>
              <View collapsable={false} style={styles.content}>
                <Animated.View
                  sharedTransitionTag="newScreen"
                  sharedTransitionStyle={sheetTargetTransition}
                  style={styles.sheetTarget}
                />
              </View>
            </SharedTransitionBoundary>
          </Screen>
        )}
      </NativeScreenStack>
    </View>
  );
}

declare global {
  var managerBeforeStartRecording: typeof global.LayoutAnimationsManager;
}

// LayoutAnimationType.SHARED_ELEMENT_TRANSITION, which the package exports only as a type.
const SHARED_ELEMENT_TRANSITION = 4 as LayoutAnimationType;

type SharedTransitionStart = {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
};

function measureWindowY(ref: AnimatedRef<Animated.View>) {
  return runOnUIBlocking(() => {
    'worklet';
    return measure(ref)?.pageY ?? NaN;
  });
}

// Records the source and target that each shared transition start gets, in root coordinates.
// Blocks the main thread for `stall` ms after the first start, in the mount that runs it.
async function recordSharedTransitionStarts(stall = 0) {
  const starts = makeMutable<SharedTransitionStart[]>([]);
  const stallEnd = makeMutable(0);
  await runOnUIBlocking(() => {
    'worklet';
    const original = global.LayoutAnimationsManager;
    global.LayoutAnimationsManager = {
      start: (tag, type, values, config) => {
        if (type === SHARED_ELEMENT_TRANSITION) {
          starts.value = [
            ...starts.value,
            {
              sourceX: values.currentGlobalOriginX ?? NaN,
              sourceY: values.currentGlobalOriginY ?? NaN,
              targetX: values.targetGlobalOriginX ?? NaN,
              targetY: values.targetGlobalOriginY ?? NaN,
            },
          ];
        }
        original.start(tag, type, values, config);
        if (type === SHARED_ELEMENT_TRANSITION && stallEnd.value === 0) {
          const end = performance.now() + stall;
          while (performance.now() < end) {
            // The main thread is busy.
          }
          stallEnd.value = performance.now();
        }
      },
      stop: original.stop,
    };
    global.managerBeforeStartRecording = original;
  });
  return {
    starts,
    stallEnd,
    stop: () =>
      runOnUIBlocking(() => {
        'worklet';
        global.LayoutAnimationsManager = global.managerBeforeStartRecording;
      }),
  };
}

describe('Shared transition to a new native stack screen', () => {
  (Platform.OS === 'android' ? test : test.skip)(
    'keeps a native-stack modal transition enabled',
    async () => {
      await render(<StackWithHeader modal />);
      await waitForNotification(STACK_READY);
      await waitForFrames(10);
      const { starts, stop } = await recordSharedTransitionStarts();
      try {
        navigation.navigate('Second');
        await waitForNotification(FORWARD_FINISHED);
        expect(starts.value.length).toBeWithinRange(1, 100);
        const targetRef = boxRefs.second;
        const props = await runOnUIBlocking(() => {
          'worklet';
          return measure(targetRef);
        });
        expect(props?.width).toBe(160);
      } finally {
        await stop();
      }
      await render(null);
    }
  );

  // On Android, the first frame of a new screen starts below its header until React Native Screens sends the
  // native frame.
  test('moves toward the target of a new screen below a header', async () => {
    await render(<StackWithHeader />);
    await waitForNotification(STACK_READY);
    await waitForFrames(10);
    const firstWindowY = await measureWindowY(boxRefs.first);
    const { starts, stop } = await recordSharedTransitionStarts();
    try {
      navigation.navigate('Second');
      await waitForNotification(FORWARD_FINISHED);
      await waitForFrames(10);
      const secondWindowY = await measureWindowY(boxRefs.second);
      const forwardStarts = starts.value.length;
      expect(forwardStarts).toBeWithinRange(1, 100);
      const rootOffset = firstWindowY - starts.value[0].sourceY;
      const secondY = secondWindowY - rootOffset;
      expect(secondY).toBeWithinRange(1, 10000);
      navigation.navigate('Third');
      await expectEventually(() => starts.value.length > forwardStarts).toBe(
        true
      );
      expect(starts.value[forwardStarts].sourceY).toBeWithinRange(
        secondY - 1,
        secondY + 1
      );
      // On iOS, the push corrects the target of its first start with a later start (React Native Screens 4.27)
      // or with a target update (4.30), so only the landing above checks it.
      if (Platform.OS === 'android') {
        for (const { targetY } of starts.value.slice(0, forwardStarts)) {
          expect(targetY).toBeWithinRange(secondY - 1, secondY + 1);
        }
      }
    } finally {
      await stop();
    }
    await render(null);
  });

  test('flies for its duration after the mount of the new screen blocks the main thread', async () => {
    await render(<StackWithHeader />);
    await waitForNotification(STACK_READY);
    await waitForFrames(10);
    const { stallEnd, stop } = await recordSharedTransitionStarts(600);
    try {
      navigation.navigate('Second');
      await waitForNotification(FORWARD_FINISHED);
    } finally {
      await stop();
    }
    expect(forwardFinishTime.value - stallEnd.value).toBeWithinRange(
      DURATION - 50,
      3 * DURATION
    );
    await render(null);
  });
});

if (Platform.OS === 'ios') {
  describe('Shared transition to a native sheet', () => {
    test.each([true, false])(
      'does not start a custom animation toward the sheet placeholder (animated: %p)',
      async (animated) => {
        const { starts } = await openSheet(
          animated,
          SharedTransition.custom(customSheetAnimation)
        );
        expect(starts.length).toBe(1);
        expect(starts[0].targetY).toBeWithinRange(starts[0].sourceY + 1, 10000);
      }
    );

    // The placeholder of the sheet is above the source, and the sheet is below it.
    test.each([true, false])(
      'does not move a built-in animation toward the sheet placeholder (animated: %p)',
      async (animated) => {
        const { starts, sourceY, flightY } = await openSheet(
          animated,
          SharedTransition.duration(DURATION).easing(Easing.linear)
        );
        expect(starts.length).toBe(1);
        expect(Math.min(...flightY)).toBeWithinRange(
          sourceY - PLACEHOLDER_DRIFT,
          10000
        );
        expect(Math.max(...flightY)).toBeWithinRange(sourceY + 1, 10000);
      }
    );
  });
}

const PLACEHOLDER_DRIFT = 3;
const FLIGHT_SAMPLES = 20;

async function openSheet(animated: boolean, builder: SharedTransition) {
  const id = sheetTestId++;
  const forwardFinished = `sheetForwardFinished${id}`;
  const dismissed = `sheetDismissed${id}`;
  const transition = builder.withCallback((finished) => {
    'worklet';
    if (finished) notify(forwardFinished);
  });
  const renderSheet = (phase: 'source' | 'sheet' | 'closed') =>
    render(
      <StackWithSheet
        animated={animated}
        transition={transition}
        dismissed={dismissed}
        phase={phase}
      />
    );
  await renderSheet('source');
  await waitForNotification(STACK_READY);
  await waitForFrames(10);
  const sourceTag = getTestComponent('sheetSource').getTag();
  const sourceY = await screenY(sourceTag);
  const { starts, stop } = await recordSharedTransitionStarts();
  try {
    await renderSheet('sheet');
    const flightY: number[] = [];
    for (let sample = 0; sample < FLIGHT_SAMPLES; sample++) {
      flightY.push(await screenY(sourceTag));
      await waitForFrames(1);
    }
    await waitForNotification(forwardFinished);
    await waitForFrames(10);
    return { starts: starts.value, sourceY, flightY };
  } finally {
    try {
      await stop();
      await renderSheet('closed');
      await waitForNotification(dismissed);
    } finally {
      await render(null);
    }
  }
}

async function screenY(tag: number) {
  return (await RuntimeTestObserver!.observeLocationOnScreen(tag))?.y ?? NaN;
}

if (Platform.OS === 'ios') {
  describe('Shared transition to a full-screen modal', () => {
    test.each([
      { native: true, animated: true },
      { native: true, animated: false },
      { native: false, animated: true },
      { native: false, animated: false },
    ])(
      'finishes both directions and restores the source parent (native: ${native}, animated: ${animated})',
      async ({ native, animated }) => {
        const id = sheetTestId++;
        const forwardFinished = `fullScreenForwardFinished${id}`;
        const reverseFinished = `fullScreenReverseFinished${id}`;
        const dismissed = `fullScreenDismissed${id}`;
        const callbacks = makeMutable({ forward: 0, reverse: 0, failed: 0 });
        const sourceTransition = SharedTransition.duration(DURATION)
          .easing(Easing.linear)
          .withCallback((finished) => {
            'worklet';
            callbacks.value = {
              ...callbacks.value,
              forward: callbacks.value.forward + (finished ? 1 : 0),
              failed: callbacks.value.failed + (finished ? 0 : 1),
            };
            if (finished) notify(forwardFinished);
          });
        const targetTransition = SharedTransition.duration(DURATION)
          .easing(Easing.linear)
          .withCallback((finished) => {
            'worklet';
            callbacks.value = {
              ...callbacks.value,
              reverse: callbacks.value.reverse + (finished ? 1 : 0),
              failed: callbacks.value.failed + (finished ? 0 : 1),
            };
            if (finished) notify(reverseFinished);
          });
        const show = (phase: 'source' | 'open' | 'closed') =>
          render(
            <FullScreenModal
              native={native}
              animated={animated}
              phase={phase}
              sourceTransition={sourceTransition}
              targetTransition={targetTransition}
              dismissed={dismissed}
            />
          );
        await show('source');
        await waitForFrames(10);
        const sourceTag = getTestComponent('fullScreenSource').getTag();
        const parent = await RuntimeTestObserver!.observeParent(sourceTag);
        expect(parent).not.toBe(null);
        const source =
          (await RuntimeTestObserver!.observeLocationOnScreen(sourceTag))!;
        let closed = false;
        try {
          await show('open');
          const forward = await sampleFlight(sourceTag);
          await waitForNotification(forwardFinished);
          await waitForFrames(10);
          const targetTag = getTestComponent('fullScreenTarget').getTag();
          expect(await RuntimeTestObserver!.observeParent(targetTag)).not.toBe(
            null
          );
          const target =
            (await RuntimeTestObserver!.observeLocationOnScreen(targetTag))!;
          expectFlightBetween(forward, source, target);
          await show('closed');
          await waitForNotification(dismissed);
          closed = true;
          await waitForNotification(reverseFinished);
          await waitForFrames(10);
          const result = await runOnUIBlocking(() => {
            'worklet';
            return callbacks.value;
          });
          expect(result.forward).toBe(1);
          expect(result.reverse).toBe(1);
          expect(result.failed).toBe(0);
          expect(getTestComponent('fullScreenSource').getTag()).toBe(sourceTag);
          expect(await RuntimeTestObserver!.observeParent(sourceTag)).toBe(
            parent
          );
        } finally {
          try {
            if (!closed) {
              await show('closed');
              await waitForNotification(dismissed);
            }
          } finally {
            await render(null);
          }
        }
      }
    );
  });
}

function FullScreenModal({
  native,
  animated,
  phase,
  sourceTransition,
  targetTransition,
  dismissed,
}: {
  native: boolean;
  animated: boolean;
  phase: 'source' | 'open' | 'closed';
  sourceTransition: SharedTransition;
  targetTransition: SharedTransition;
  dismissed: string;
}) {
  const open = phase === 'open';
  const source = (
    <FullScreenBox source active={!open} transition={sourceTransition} />
  );
  const target = (
    <FullScreenBox source={false} active={open} transition={targetTransition} />
  );
  if (!native) {
    return (
      <View style={styles.root}>
        {source}
        <Modal
          visible={open}
          presentationStyle="fullScreen"
          animationType={animated ? 'slide' : 'none'}
          onDismiss={() => notify(dismissed)}>
          {target}
        </Modal>
      </View>
    );
  }
  return (
    <NativeScreenStack
      style={styles.root}
      onFinishTransitioning={() => {
        if (phase === 'closed') notify(dismissed);
      }}>
      <Screen isNativeStack activityState={2} style={styles.root}>
        {source}
      </Screen>
      {open && (
        <Screen
          isNativeStack
          activityState={2}
          style={styles.root}
          stackPresentation="fullScreenModal"
          stackAnimation={animated ? 'default' : 'none'}>
          {target}
        </Screen>
      )}
    </NativeScreenStack>
  );
}

function FullScreenBox({
  source,
  active,
  transition,
}: {
  source: boolean;
  active: boolean;
  transition: SharedTransition;
}) {
  const ref = useTestRef(source ? 'fullScreenSource' : 'fullScreenTarget');
  return (
    <SharedTransitionBoundary isActive={active}>
      <View collapsable={false} style={styles.content}>
        <Animated.View
          ref={ref}
          sharedTransitionTag="fullScreen"
          sharedTransitionStyle={transition}
          style={source ? styles.sheetSource : styles.sheetTarget}
        />
      </View>
    </SharedTransitionBoundary>
  );
}

if (Platform.OS === 'ios') {
  describe('Shared transition to a modal with a flip animation', () => {
    // A built-in animation starts before the target is in the window and then
    // follows it, so only a custom animation starts toward the settled target.
    test.each([
      { name: 'built-in', builder: linearTransitionBuilder, custom: false },
      { name: 'custom', builder: customTransitionBuilder, custom: true },
    ])(
      'moves the ${name} animation between the settled frames, not the flipped ones',
      async ({ builder, custom }) => {
        const id = sheetTestId++;
        const forwardFinished = `flipForwardFinished${id}`;
        const reverseFinished = `flipReverseFinished${id}`;
        const dismissed = `flipDismissed${id}`;
        const sourceTransition = builder().withCallback((finished) => {
          'worklet';
          if (finished) notify(forwardFinished);
        });
        const targetTransition = builder().withCallback((finished) => {
          'worklet';
          if (finished) notify(reverseFinished);
        });
        const show = (phase: 'source' | 'open' | 'closed') =>
          render(
            <FlipModal
              phase={phase}
              sourceTransition={sourceTransition}
              targetTransition={targetTransition}
              dismissed={dismissed}
            />
          );
        await show('source');
        await waitForFrames(10);
        const sourceTag = getTestComponent('flipSource').getTag();
        const source =
          (await RuntimeTestObserver!.observeLocationOnScreen(sourceTag))!;
        const { starts, stop } = await recordSharedTransitionStarts();
        let closed = false;
        try {
          await show('open');
          const forward = await sampleFlight(sourceTag);
          await waitForNotification(forwardFinished);
          await waitForFrames(10);
          const targetTag = getTestComponent('flipTarget').getTag();
          const target =
            (await RuntimeTestObserver!.observeLocationOnScreen(targetTag))!;
          expect(starts.value.length).toBe(1);
          if (custom) {
            const start = starts.value[0];
            expect(start.targetX - start.sourceX).toBeWithinRange(
              target.x - source.x - 1,
              target.x - source.x + 1
            );
            expect(start.targetY - start.sourceY).toBeWithinRange(
              target.y - source.y - 1,
              target.y - source.y + 1
            );
          }
          expectFlightBetween(forward, source, target);
          expect(Math.max(...forward.x)).toBeWithinRange(
            source.x + FLIP_MIN_PROGRESS,
            target.x + 1
          );

          await show('closed');
          closed = true;
          const reverse = await sampleFlight(targetTag);
          await waitForNotification(reverseFinished);
          await waitForNotification(dismissed);
          expectFlightBetween(reverse, source, target);
          expect(Math.min(...reverse.x)).toBeWithinRange(
            source.x - 1,
            target.x - FLIP_MIN_PROGRESS
          );
        } finally {
          try {
            await stop();
            if (!closed) {
              await show('closed');
              await waitForNotification(dismissed);
            }
          } finally {
            await render(null);
          }
        }
      }
    );
  });

  describe('Shared transition to a modal that replaces another modal', () => {
    // UIKit presents the new modal after the old one closes, which takes longer than TARGET_WINDOW_WAIT.
    test.each([
      {
        name: 'built-in',
        builder: () => SharedTransition.duration(TARGET_WINDOW_WAIT / 2),
      },
      { name: 'custom', builder: customTransitionBuilder },
    ])('lands the ${name} animation in the new modal', async ({ builder }) => {
      const id = sheetTestId++;
      const opened = `replacedModalOpened${id}`;
      const replaced = `replacedModalReplaced${id}`;
      const dismissed = `replacedModalDismissed${id}`;
      const landed = makeMutable(false);
      const openTransition = builder().withCallback((finished) => {
        'worklet';
        if (finished) notify(opened);
      });
      const replaceTransition = builder().withCallback((finished) => {
        'worklet';
        landed.value = finished;
        notify(replaced);
      });
      const show = (phase: ReplacedModalPhase) =>
        render(
          <ReplacedModal
            phase={phase}
            openTransition={openTransition}
            replaceTransition={replaceTransition}
            dismissed={dismissed}
          />
        );
      await show('source');
      await waitForFrames(10);
      try {
        await show('first');
        await waitForNotification(opened);
        await show('second');
        await waitForNotification(replaced);
        const result = await runOnUIBlocking(() => {
          'worklet';
          return landed.value;
        });
        expect(result).toBe(true);
      } finally {
        await show('closed');
        await waitForNotification(dismissed);
        await render(null);
      }
    });
  });

  describe('Shared transition to a Modal that never shows', () => {
    // React Native does not retry a Modal that UIKit refuses to present because another one is open.
    test.each([
      { name: 'built-in', builder: linearTransitionBuilder },
      { name: 'custom', builder: customTransitionBuilder },
    ])(
      'puts the view of the ${name} animation back in the open Modal',
      async ({ builder }) => {
        const shown = `neverShownModalSource${sheetTestId++}`;
        const { callbacks, transition } = countedCallbacks(builder());
        const show = (secondOpen: boolean) =>
          render(
            <TwoModals
              secondOpen={secondOpen}
              transition={transition}
              shown={shown}
            />
          );
        await show(false);
        await waitForNotification(shown);
        await waitForFrames(10);
        const sourceTag = getTestComponent('openModalSource').getTag();
        const parent = await RuntimeTestObserver!.observeParent(sourceTag);
        try {
          await show(true);
          await expectReportedCallbacks(callbacks, 0, 1);
          await expectEventually(() =>
            RuntimeTestObserver!.observeParent(sourceTag)
          ).toBe(parent);
        } finally {
          await render(null);
        }
      }
    );
  });
}

function TwoModals({
  secondOpen,
  transition,
  shown,
}: {
  secondOpen: boolean;
  transition: SharedTransition;
  shown: string;
}) {
  const sourceRef = useTestRef('openModalSource');
  return (
    <View style={styles.root}>
      <Modal visible animationType="none" onShow={() => notify(shown)}>
        <SharedTransitionBoundary isActive={!secondOpen}>
          <View collapsable={false} style={styles.content}>
            <Animated.View
              ref={sourceRef}
              sharedTransitionTag="twoModals"
              sharedTransitionStyle={transition}
              style={styles.sheetSource}
            />
          </View>
        </SharedTransitionBoundary>
      </Modal>
      <Modal visible={secondOpen} animationType="none">
        <SharedTransitionBoundary isActive={secondOpen}>
          <View collapsable={false} style={styles.content}>
            <Animated.View
              sharedTransitionTag="twoModals"
              sharedTransitionStyle={transition}
              style={styles.sheetTarget}
            />
          </View>
        </SharedTransitionBoundary>
      </Modal>
    </View>
  );
}

type ReplacedModalPhase = 'source' | 'first' | 'second' | 'closed';

function ReplacedModal({
  phase,
  openTransition,
  replaceTransition,
  dismissed,
}: {
  phase: ReplacedModalPhase;
  openTransition: SharedTransition;
  replaceTransition: SharedTransition;
  dismissed: string;
}) {
  const modal = phase === 'first' || phase === 'second' ? phase : null;
  return (
    <NativeScreenStack
      style={styles.root}
      onFinishTransitioning={() => {
        if (phase === 'closed') notify(dismissed);
      }}>
      <Screen isNativeStack activityState={2} style={styles.root}>
        <ReplacedModalBox
          active={!modal}
          transition={openTransition}
          style={styles.sheetSource}
        />
      </Screen>
      {modal && (
        <Screen
          key={modal}
          isNativeStack
          activityState={2}
          style={styles.root}
          stackPresentation="modal">
          <ReplacedModalBox
            active
            transition={replaceTransition}
            style={modal === 'first' ? styles.sheetTarget : styles.flipTarget}
          />
        </Screen>
      )}
    </NativeScreenStack>
  );
}

function ReplacedModalBox({
  active,
  transition,
  style,
}: {
  active: boolean;
  transition: SharedTransition;
  style: StyleProp<ViewStyle>;
}) {
  return (
    <SharedTransitionBoundary isActive={active}>
      <View collapsable={false} style={styles.content}>
        <Animated.View
          sharedTransitionTag="replacedModal"
          sharedTransitionStyle={transition}
          style={style}
        />
      </View>
    </SharedTransitionBoundary>
  );
}

// About 0.65 s of a flight of DURATION. The flip takes about 0.6 s.
const MODAL_FLIGHT_SAMPLES = 40;
// The target of the flip is to the right of the source.
const FLIP_MIN_PROGRESS = 20;

type Flight = { x: number[]; y: number[]; scaleX: number[] };
type ScreenPoint = { x: number; y: number };

async function sampleFlight(tag: number): Promise<Flight> {
  const flight: Flight = { x: [], y: [], scaleX: [] };
  for (let sample = 0; sample < MODAL_FLIGHT_SAMPLES; sample++) {
    const location = await RuntimeTestObserver!.observeLocationOnScreen(tag);
    flight.x.push(location?.x ?? NaN);
    flight.y.push(location?.y ?? NaN);
    const transform = await RuntimeTestObserver!.observeTransform(tag);
    flight.scaleX.push(transform?.matrix[0] ?? NaN);
    await waitForFrames(1);
  }
  return flight;
}

function expectFlightBetween(
  flight: Flight,
  source: ScreenPoint,
  target: ScreenPoint
) {
  expectWithin(flight.x, source.x, target.x);
  expectWithin(flight.y, source.y, target.y);
  expectWithin(flight.scaleX, 1, 1, 0.01);
}

function expectWithin(values: number[], a: number, b: number, tolerance = 1) {
  const low = Math.min(a, b) - tolerance;
  const high = Math.max(a, b) + tolerance;
  expect(Math.min(...values)).toBeWithinRange(low, high);
  expect(Math.max(...values)).toBeWithinRange(low, high);
}

function linearTransitionBuilder() {
  return SharedTransition.duration(DURATION).easing(Easing.linear);
}

function customTransitionBuilder() {
  return SharedTransition.custom(customSheetAnimation);
}

function FlipModal({
  phase,
  sourceTransition,
  targetTransition,
  dismissed,
}: {
  phase: 'source' | 'open' | 'closed';
  sourceTransition: SharedTransition;
  targetTransition: SharedTransition;
  dismissed: string;
}) {
  const open = phase === 'open';
  return (
    <NativeScreenStack
      style={styles.root}
      onFinishTransitioning={() => {
        if (phase === 'closed') notify(dismissed);
      }}>
      <Screen isNativeStack activityState={2} style={styles.root}>
        <FlipBox source active={!open} transition={sourceTransition} />
      </Screen>
      {open && (
        <Screen
          isNativeStack
          activityState={2}
          style={styles.root}
          stackPresentation="modal"
          stackAnimation="flip">
          <FlipBox source={false} active transition={targetTransition} />
        </Screen>
      )}
    </NativeScreenStack>
  );
}

function FlipBox({
  source,
  active,
  transition,
}: {
  source: boolean;
  active: boolean;
  transition: SharedTransition;
}) {
  const ref = useTestRef(source ? 'flipSource' : 'flipTarget');
  return (
    <SharedTransitionBoundary isActive={active}>
      <View collapsable={false} style={styles.content}>
        <Animated.View
          ref={ref}
          sharedTransitionTag="flip"
          sharedTransitionStyle={transition}
          style={source ? styles.sheetSource : styles.flipTarget}
        />
      </View>
    </SharedTransitionBoundary>
  );
}

function MountedBoundaries({ active }: { active: boolean }) {
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          sharedTransitionTag="mounted"
          sharedTransitionStyle={linearTransition}
          style={styles.busySource}
        />
      </SharedTransitionBoundary>
      <SharedTransitionBoundary isActive={active}>
        {active && (
          <Animated.View
            sharedTransitionTag="mounted"
            sharedTransitionStyle={linearTransition}
            style={styles.busyTarget}
          />
        )}
      </SharedTransitionBoundary>
    </View>
  );
}

if (Platform.OS === 'ios') {
  describe('Shared transition to a pre-mounted boundary', () => {
    test('starts a new target inside a boundary that is already in the window', async () => {
      await render(<MountedBoundaries active={false} />);
      await waitForFrames(10);
      const { starts, stop } = await recordSharedTransitionStarts();
      try {
        await render(<MountedBoundaries active />);
        await waitForNotification(FORWARD_FINISHED);
        expect(starts.value.length).toBe(1);
        const first = starts.value[0];
        expect(first.targetY - first.sourceY).toBeWithinRange(199.5, 200.5);
      } finally {
        await stop();
        await render(null);
      }
    });
  });
}

function PendingScreen({
  active,
  showTarget,
  nativeActive,
  targetTop = 200,
  hostWidth = 10,
  transition = linearTransition,
}: {
  active: boolean;
  showTarget: boolean;
  nativeActive: boolean;
  targetTop?: number;
  hostWidth?: number;
  transition?: SharedTransition;
}) {
  const source = useTestRef('heldSource');
  const target = useTestRef('heldTarget');
  const sourceRef = useAnimatedRef<Animated.View>();
  const targetRef = useAnimatedRef<Animated.View>();
  boxRefs.heldSource = sourceRef;
  boxRefs.heldTarget = targetRef;
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          ref={(node: ComponentRef<typeof Animated.View> | null) => {
            source.current = node;
            sourceRef(node);
          }}
          sharedTransitionTag="held"
          sharedTransitionStyle={transition}
          style={styles.busySource}
        />
      </SharedTransitionBoundary>
      <View
        collapsable={false}
        style={{ position: 'absolute', width: hostWidth, height: 1 }}
      />
      <ScreenContainer style={styles.root}>
        <Screen
          activityState={nativeActive ? 2 : 0}
          freezeOnBlur={false}
          style={styles.root}>
          <SharedTransitionBoundary isActive={active}>
            {showTarget && (
              <Animated.View
                ref={(node: ComponentRef<typeof Animated.View> | null) => {
                  target.current = node;
                  targetRef(node);
                }}
                sharedTransitionTag="held"
                sharedTransitionStyle={transition}
                style={[styles.busyTarget, { top: targetTop }]}
              />
            )}
          </SharedTransitionBoundary>
        </Screen>
      </ScreenContainer>
    </View>
  );
}

function NestedPendingScreen({
  active,
  outerTransition,
  innerTransition,
}: {
  active: boolean;
  outerTransition: SharedTransition;
  innerTransition: SharedTransition;
}) {
  const box = (isSource: boolean) => (
    <Animated.View
      sharedTransitionTag="nestedOuter"
      sharedTransitionStyle={outerTransition}
      style={isSource ? styles.nestedOuter : styles.busyTarget}>
      <Animated.View
        sharedTransitionTag="nestedInner"
        sharedTransitionStyle={innerTransition}
        style={isSource ? styles.nestedInner : styles.nestedInnerTarget}
      />
    </Animated.View>
  );
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        {box(true)}
      </SharedTransitionBoundary>
      <ScreenContainer style={styles.root}>
        <Screen activityState={0} freezeOnBlur={false} style={styles.root}>
          <SharedTransitionBoundary isActive={active}>
            {box(false)}
          </SharedTransitionBoundary>
        </Screen>
      </ScreenContainer>
    </View>
  );
}

function MovedOnScreens({
  active,
  transition,
}: {
  active: 'first' | 'second' | 'detached';
  transition: SharedTransition;
}) {
  const first = useTestRef('movedOnFirst');
  const second = useTestRef('movedOnSecond');
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={active === 'first'}>
        <Animated.View
          ref={first}
          sharedTransitionTag="movedOn"
          sharedTransitionStyle={transition}
          style={styles.busySource}
        />
      </SharedTransitionBoundary>
      <SharedTransitionBoundary isActive={active === 'second'}>
        <Animated.View
          ref={second}
          sharedTransitionTag="movedOn"
          sharedTransitionStyle={transition}
          style={styles.busyTarget}
        />
      </SharedTransitionBoundary>
      <ScreenContainer style={styles.root}>
        <Screen activityState={0} freezeOnBlur={false} style={styles.root}>
          <SharedTransitionBoundary isActive={active === 'detached'}>
            <Animated.View
              sharedTransitionTag="movedOn"
              sharedTransitionStyle={transition}
              style={[styles.busyTarget, { top: 400 }]}
            />
          </SharedTransitionBoundary>
        </Screen>
      </ScreenContainer>
    </View>
  );
}

const SHORT_DURATION = 100;

function countedCallbacks(builder: SharedTransition) {
  const counts = makeMutable({ finished: 0, failed: 0 });
  const transition = builder.withCallback((finished) => {
    'worklet';
    counts.value = {
      finished: counts.value.finished + (finished ? 1 : 0),
      failed: counts.value.failed + (finished ? 0 : 1),
    };
  });
  const callbacks = () =>
    runOnUIBlocking(() => {
      'worklet';
      return counts.value;
    });
  return { callbacks, transition };
}

// The callback runs in the frame after the run ends.
async function expectReportedCallbacks(
  read: () => Promise<{ finished: number; failed: number }>,
  finished: number,
  failed: number
) {
  await expectEventually(async () => {
    const counts = await read();
    return counts.finished + counts.failed;
  }).toBe(finished + failed);
  await expectCallbacks(read, finished, failed);
}

async function expectCallbacks(
  read: () => Promise<{ finished: number; failed: number }>,
  finished: number,
  failed: number
) {
  const counts = await read();
  expect(counts.finished).toBe(finished);
  expect(counts.failed).toBe(failed);
}

if (Platform.OS === 'ios') {
  describe('Shared transition with a pending native boundary', () => {
    test('uses the latest target geometry of a custom animation after unrelated updates while waiting', async () => {
      const transition = snapshotTransition;
      await render(
        <PendingScreen
          active={false}
          showTarget
          nativeActive={false}
          transition={transition}
        />
      );
      await waitForFrames(10);
      const sourceWindowY = await measureWindowY(boxRefs.heldSource);
      const { starts, stop } = await recordSharedTransitionStarts();
      try {
        await render(
          <PendingScreen
            active
            showTarget
            nativeActive={false}
            transition={transition}
          />
        );
        await waitForFrames(3);
        expect(starts.value.length).toBe(0);
        await render(
          <PendingScreen
            active
            showTarget
            nativeActive={false}
            targetTop={250}
            hostWidth={30}
            transition={transition}
          />
        );
        await waitForFrames(3);
        expect(starts.value.length).toBe(0);
        await render(
          <PendingScreen
            active
            showTarget
            nativeActive
            targetTop={250}
            hostWidth={30}
            transition={transition}
          />
        );
        await waitForNotification(FORWARD_FINISHED);
        await waitForFrames(10);
        expect(starts.value.length).toBe(1);
        const targetWindowY = await measureWindowY(boxRefs.heldTarget);
        const rootOffset = sourceWindowY - starts.value[0].sourceY;
        expect(starts.value[0].targetY).toBeWithinRange(
          targetWindowY - rootOffset - 1,
          targetWindowY - rootOffset + 1
        );
      } finally {
        try {
          await stop();
        } finally {
          await render(null);
        }
      }
    });
    // The animation clock stands still until the test moves it, so the real-time window limit passes during the
    // animation.
    test('starts a built-in animation at once and lands after the boundary enters the window', async () => {
      const { callbacks, transition } = countedCallbacks(
        SharedTransition.duration(SHORT_DURATION).easing(Easing.linear)
      );
      const show = (nativeActive: boolean) =>
        render(
          <PendingScreen
            active
            showTarget
            nativeActive={nativeActive}
            transition={transition}
          />
        );
      await mockAnimationTimer({ autoAdvance: false });
      await render(
        <PendingScreen
          active={false}
          showTarget
          nativeActive={false}
          transition={transition}
        />
      );
      await waitForFrames(10);
      const sourceTag = getTestComponent('heldSource').getTag();
      const parent = await RuntimeTestObserver!.observeParent(sourceTag);
      const { starts, stop } = await recordSharedTransitionStarts();
      try {
        await show(false);
        await waitForFrames(3);
        expect(starts.value.length).toBe(1);
        await wait(TARGET_WINDOW_WAIT + 100);
        expect(await RuntimeTestObserver!.observeParent(sourceTag)).not.toBe(
          parent
        );
        await expectCallbacks(callbacks, 0, 0);
        await show(true);
        await waitForFrames(3);
        expect(await RuntimeTestObserver!.observeParent(sourceTag)).not.toBe(
          parent
        );
        await advanceAnimationTimer(SHORT_DURATION);
        await expectEventually(
          async () =>
            (await RuntimeTestObserver!.observeParent(sourceTag)) === parent
        ).toBe(true);
        expect(
          (await getTestComponent('heldTarget').getMountedViewProps())?.opacity
        ).toBe(1);
        expect(
          (await getTestComponent('heldSource').getMountedViewProps())?.opacity
        ).toBe(0);
        expect(starts.value.length).toBe(1);
        await expectReportedCallbacks(callbacks, 1, 0);
      } finally {
        try {
          await stop();
        } finally {
          await render(null);
        }
      }
    });
    test('ends a built-in animation at its end when the screen stays detached', async () => {
      const { callbacks, transition } = countedCallbacks(
        SharedTransition.duration(DURATION).easing(Easing.linear)
      );
      const show = (active: boolean, nativeActive = false) =>
        render(
          <PendingScreen
            active={active}
            showTarget
            nativeActive={nativeActive}
            transition={transition}
          />
        );
      await mockAnimationTimer({ autoAdvance: false });
      await show(false);
      await waitForFrames(10);
      const sourceTag = getTestComponent('heldSource').getTag();
      const parent = await RuntimeTestObserver!.observeParent(sourceTag);
      const { starts, stop } = await recordSharedTransitionStarts();
      try {
        await show(true);
        await waitForFrames(3);
        expect(starts.value.length).toBe(1);
        await wait(TARGET_WINDOW_WAIT + 100);
        await advanceAnimationTimer(DURATION / 2);
        expect(await RuntimeTestObserver!.observeParent(sourceTag)).not.toBe(
          parent
        );
        await expectCallbacks(callbacks, 0, 0);
        await advanceAnimationTimer(DURATION / 2);
        await expectEventually(
          async () =>
            (await RuntimeTestObserver!.observeParent(sourceTag)) === parent
        ).toBe(true);
        expect(
          (await getTestComponent('heldSource').getMountedViewProps())?.opacity
        ).toBe(1);
        await expectReportedCallbacks(callbacks, 0, 1);
        await show(true, true);
        await waitForFrames(10);
        expect(
          (await getTestComponent('heldTarget').getMountedViewProps())?.opacity
        ).toBe(1);
        expect(starts.value.length).toBe(1);
      } finally {
        try {
          await stop();
        } finally {
          await render(null);
        }
      }
    });
    test.each([false, true])(
      'keeps a nested built-in animation until its end when the screen stays detached (custom outer: %p)',
      async (customOuter) => {
        const outer = countedCallbacks(
          customOuter
            ? SharedTransition.custom(customSheetAnimation)
            : SharedTransition.duration(SHORT_DURATION).easing(Easing.linear)
        );
        const inner = countedCallbacks(
          SharedTransition.duration(DURATION).easing(Easing.linear)
        );
        const show = (active: boolean) =>
          render(
            <NestedPendingScreen
              active={active}
              outerTransition={outer.transition}
              innerTransition={inner.transition}
            />
          );
        await mockAnimationTimer({ autoAdvance: false });
        await show(false);
        await waitForFrames(10);
        try {
          await show(true);
          await waitForFrames(3);
          await advanceAnimationTimer(SHORT_DURATION);
          await wait(TARGET_WINDOW_WAIT + 100);
          await waitForFrames(3);
          await expectCallbacks(inner.callbacks, 0, 0);
          await expectCallbacks(outer.callbacks, 0, 0);
          await advanceAnimationTimer(DURATION);
          await expectReportedCallbacks(inner.callbacks, 0, 1);
          await expectReportedCallbacks(outer.callbacks, 0, 1);
        } finally {
          await render(null);
        }
      }
    );
    test('ends a custom start when the screen stays detached', async () => {
      const { callbacks: readCallbacks, transition } = countedCallbacks(
        SharedTransition.custom(customSheetAnimation)
      );
      const show = (active: boolean) =>
        render(
          <PendingScreen
            active={active}
            showTarget
            nativeActive={false}
            transition={transition}
          />
        );
      await show(false);
      await waitForFrames(10);
      const sourceTag = getTestComponent('heldSource').getTag();
      const parent = await RuntimeTestObserver!.observeParent(sourceTag);
      const { starts, stop } = await recordSharedTransitionStarts();
      try {
        await show(true);
        await waitForFrames(2);
        expect(await RuntimeTestObserver!.observeParent(sourceTag)).not.toBe(
          parent
        );
        await wait(TARGET_WINDOW_WAIT + 300);
        expect(await RuntimeTestObserver!.observeParent(sourceTag)).toBe(
          parent
        );
        expect(
          (await getTestComponent('heldSource').getMountedViewProps())?.opacity
        ).toBe(1);
        await expectReportedCallbacks(readCallbacks, 0, 1);
        await render(
          <PendingScreen
            active
            showTarget
            nativeActive
            transition={transition}
          />
        );
        await waitForFrames(10);
        expect(
          (await getTestComponent('heldTarget').getMountedViewProps())?.opacity
        ).toBe(1);
        expect(starts.value.length).toBe(0);
      } finally {
        try {
          await stop();
        } finally {
          await render(null);
        }
      }
    });
    test.each([
      { custom: true, end: TARGET_WINDOW_WAIT },
      { custom: false, end: DURATION },
    ])(
      'shows the current source when a moved-on start stays detached (custom: ${custom})',
      async ({ custom, end }) => {
        const transition = custom ? snapshotTransition : linearTransition;
        await render(<MovedOnScreens active="first" transition={transition} />);
        await waitForFrames(10);
        const firstTag = getTestComponent('movedOnFirst').getTag();
        const firstParent = await RuntimeTestObserver!.observeParent(firstTag);
        try {
          await render(
            <MovedOnScreens active="second" transition={transition} />
          );
          await waitForFrames(3);
          await render(
            <MovedOnScreens active="detached" transition={transition} />
          );
          await wait(end + 300);
          expect(await RuntimeTestObserver!.observeParent(firstTag)).toBe(
            firstParent
          );
          expect(
            (await getTestComponent('movedOnSecond').getMountedViewProps())
              ?.opacity
          ).toBe(1);
        } finally {
          await render(null);
        }
      }
    );
    test.each([true, false])(
      'cancels a held custom start to a detached screen before a late attachment (remove target: %p)',
      async (removeTarget) => {
        const transition = snapshotTransition;
        await render(
          <PendingScreen
            active={false}
            showTarget
            nativeActive={false}
            transition={transition}
          />
        );
        await waitForFrames(10);
        const sourceTag = getTestComponent('heldSource').getTag();
        const parent = await RuntimeTestObserver!.observeParent(sourceTag);
        const { starts, stop } = await recordSharedTransitionStarts();
        try {
          const holdStart = Date.now();
          await render(
            <PendingScreen
              active
              showTarget
              nativeActive={false}
              transition={transition}
            />
          );
          await waitForFrames(3);
          expect(await RuntimeTestObserver!.observeParent(sourceTag)).not.toBe(
            parent
          );
          expect(starts.value.length).toBe(0);
          await render(
            <PendingScreen
              active={removeTarget}
              showTarget={!removeTarget}
              nativeActive={false}
              transition={transition}
            />
          );
          await expectEventually(
            async () =>
              (await RuntimeTestObserver!.observeParent(sourceTag)) === parent
          ).toBe(true);
          expect(Date.now() - holdStart).toBeWithinRange(0, TARGET_WINDOW_WAIT);
          expect(
            (await getTestComponent('heldSource').getMountedViewProps())
              ?.opacity
          ).toBe(1);
          expect(starts.value.length).toBe(0);
          await render(
            <PendingScreen
              active={false}
              showTarget
              nativeActive
              transition={transition}
            />
          );
          await waitForFrames(10);
          expect(starts.value.length).toBe(0);
          expect(getTestComponent('heldSource').getTag()).toBe(sourceTag);
        } finally {
          try {
            await stop();
          } finally {
            await render(null);
          }
        }
      }
    );
  });
}

const BUSY_TIME = 2 * DURATION;
const TARGET_WIDTH = 150;
const SOURCE_WIDTH = 60;

const busyTransition = SharedTransition.duration(DURATION / 2).easing(
  Easing.linear
);

// The busy task runs after React commits the screen, while its frames wait for the JS thread.
function BusyTarget() {
  const ref = useTestRef('busyTarget');
  useLayoutEffect(() => {
    const end = Date.now() + BUSY_TIME;
    while (Date.now() < end) {
      // Keeps the JS thread busy.
    }
  }, []);
  return (
    <SharedTransitionBoundary isActive>
      <Animated.View
        ref={ref}
        sharedTransitionTag="busy"
        sharedTransitionStyle={busyTransition}
        style={styles.busyTarget}
      />
    </SharedTransitionBoundary>
  );
}

function BusyScreens({ active }: { active: boolean }) {
  const ref = useTestRef('busySource');
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <Animated.View
          ref={ref}
          sharedTransitionTag="busy"
          sharedTransitionStyle={busyTransition}
          style={styles.busySource}
        />
      </SharedTransitionBoundary>
      {active && <BusyTarget />}
    </View>
  );
}

// Records on the UI thread whether the view was presented between the source and the target width, until it
// unmounts. On the pull model the flight can also end while the JS thread is still busy.
async function recordMidFlight(tag: number) {
  const seen = makeMutable(false);
  await runOnUIBlocking(() => {
    'worklet';
    const record = () => {
      const width = global._obtainMountedViewProps(tag, true)?.width;
      if (width === undefined) {
        return;
      }
      if (width > SOURCE_WIDTH + 5 && width < TARGET_WIDTH - 5) {
        seen.value = true;
        return;
      }
      requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
  });
  return seen;
}

describe('Shared transition that starts while the JS thread is busy', () => {
  test('moves the view', async () => {
    await render(<BusyScreens active={false} />);
    await waitForFrames(3);
    const sourceTag = getTestComponent('busySource').getTag();

    const midFlight = await recordMidFlight(sourceTag);

    await render(<BusyScreens active />);
    await expectEventually(() => midFlight.value).toBe(true);
    await render(null);
  });
});

const IDLE_FINISHED = 'idleUpdateFinished';
const IDLE_OFFSET = 200;

const idleTransition = SharedTransition.duration(DURATION / 4)
  .easing(Easing.linear)
  .withCallback((finished) => {
    'worklet';
    if (finished) {
      notify(IDLE_FINISHED);
    }
  });

function IdleUpdateScreens({
  active,
  offset,
}: {
  active: boolean;
  offset: number;
}) {
  const sourceRef = useAnimatedRef<Animated.View>();
  const targetRef = useAnimatedRef<Animated.View>();
  boxRefs.idleSource = sourceRef;
  boxRefs.idleTarget = targetRef;
  return (
    <View style={styles.root}>
      <SharedTransitionBoundary isActive={!active}>
        <View collapsable={false} style={{ top: offset }}>
          <Animated.View
            ref={sourceRef}
            sharedTransitionTag="idleUpdate"
            sharedTransitionStyle={idleTransition}
            style={styles.busySource}
          />
        </View>
      </SharedTransitionBoundary>
      {active && (
        <SharedTransitionBoundary isActive>
          <Animated.View
            ref={targetRef}
            sharedTransitionTag="idleUpdate"
            sharedTransitionStyle={idleTransition}
            style={styles.busyTarget}
          />
        </SharedTransitionBoundary>
      )}
    </View>
  );
}

describe('Shared transition after an update that starts no transition', () => {
  test('starts from where the update moved the source', async () => {
    await render(<IdleUpdateScreens active={false} offset={0} />);
    await waitForFrames(3);
    const sourceYBefore = await measureWindowY(boxRefs.idleSource);
    await render(<IdleUpdateScreens active={false} offset={IDLE_OFFSET} />);
    await waitForFrames(3);
    const sourceY = await measureWindowY(boxRefs.idleSource);
    expect(sourceY - sourceYBefore).toBeWithinRange(
      IDLE_OFFSET - 1,
      IDLE_OFFSET + 1
    );
    const { starts, stop } = await recordSharedTransitionStarts();
    try {
      await render(<IdleUpdateScreens active offset={IDLE_OFFSET} />);
      await waitForNotification(IDLE_FINISHED);
      await waitForFrames(3);
      const targetY = await measureWindowY(boxRefs.idleTarget);
      expect(starts.value.length).toBe(1);
      const start = starts.value[0];
      expect(start.targetY - start.sourceY).toBeWithinRange(
        targetY - sourceY - 1,
        targetY - sourceY + 1
      );
    } finally {
      await stop();
    }
    await render(null);
  });
});

const styles = StyleSheet.create({
  root: { width: 380, height: 700 },
  content: { flex: 1, padding: 10, backgroundColor: 'white' },
  firstBox: {
    width: 100,
    height: 40,
    marginTop: 300,
    backgroundColor: '#2277dd',
  },
  secondBox: {
    width: 160,
    height: 90,
    marginTop: 40,
    backgroundColor: '#2277dd',
  },
  thirdBox: {
    width: 100,
    height: 40,
    marginTop: 200,
    backgroundColor: '#2277dd',
  },
  sheetSource: {
    width: 150,
    height: 130,
    marginTop: 70,
    backgroundColor: '#2277dd',
  },
  sheetTarget: {
    width: 300,
    height: 260,
    marginTop: 28,
    backgroundColor: '#2277dd',
  },
  flipTarget: {
    width: 200,
    height: 260,
    marginTop: 28,
    marginLeft: 120,
    backgroundColor: '#2277dd',
  },
  busySource: {
    width: SOURCE_WIDTH,
    height: 60,
    backgroundColor: '#dd5522',
  },
  nestedOuter: {
    width: 100,
    height: 100,
    backgroundColor: '#dd5522',
  },
  nestedInner: {
    width: 40,
    height: 40,
    margin: 20,
    backgroundColor: '#22aa55',
  },
  nestedInnerTarget: {
    width: 60,
    height: 60,
    margin: 20,
    backgroundColor: '#22aa55',
  },
  busyTarget: {
    position: 'absolute',
    top: 200,
    left: 60,
    width: TARGET_WIDTH,
    height: 150,
    backgroundColor: '#2277dd',
  },
});
