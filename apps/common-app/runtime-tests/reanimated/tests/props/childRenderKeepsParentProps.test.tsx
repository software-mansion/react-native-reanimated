import type { RefObject } from 'react';
import { useImperativeHandle, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Animated, {
  getStaticFeatureFlag,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import {
  beforeEach,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  mockAnimationTimer,
  advanceAnimationTimer,
  render,
  test,
  useTestRef,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

// A React render of only a child of an Animated.View keeps the animated left
// and top of the parent: mid-animation through ReanimatedCommitHook (React's
// own props of the parent still hold the initial values), after settling
// through the settled props sync back to React. Read on the mounted view.

const PARENT_REF = 'CHILD_RENDER_PARENT';

const DURATION_MS = 500;
const RANGE = 200;
const TARGET_X = 0.5;
const TARGET_Y = 0.25;
const CHILD_MARGIN = 20;
const CHILD_SIZE_SMALL = 50;
const CHILD_SIZE_BIG = 100;
const PARENT_SIZE_SMALL = CHILD_SIZE_SMALL + 2 * CHILD_MARGIN;
const PARENT_SIZE_BIG = CHILD_SIZE_BIG + 2 * CHILD_MARGIN;

// The default easing of withTiming, Easing.inOut(Easing.quad), is 0.5 at half
// of the duration.
const HALF_DURATION_MS = DURATION_MS / 2;
const HALF_PROGRESS = 0.5;

// SETTLED_ANIMATION_THRESHOLD_MS in ReanimatedModuleProxy.cpp. Native measures
// it on the real clock, which mockAnimationTimer does not hold.
const SETTLE_THRESHOLD_MS = 1000;

// Settle threshold (1000 ms) + two ticks of FLUSH_INTERVAL_MS (500 ms): one
// syncs the props back to React, the next one erases the registry entry. The
// rest is slack for a slow emulator.
const SYNC_AND_ERASE_TIMEOUT_MS = 4000;

const { PropsRegistryGarbageCollector } =
  require('react-native-reanimated/src/PropsRegistryGarbageCollector') as {
    PropsRegistryGarbageCollector: { intervalId: unknown };
  };

const isSettledPropsSyncEnabled =
  getStaticFeatureFlag('FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS') &&
  !getStaticFeatureFlag('USE_ANIMATION_BACKEND');
const settledTest = isSettledPropsSyncEnabled ? test : test.skip;

type ChildHandle = { toggleSize: () => void };

// Written during render, read by the test. Reset in beforeEach.
let childHandle: RefObject<ChildHandle | null> = { current: null };
let position: { x: SharedValue<number>; y: SharedValue<number> } | null = null;

function Child({ ref }: { ref: RefObject<ChildHandle | null> }) {
  const [big, setBig] = useState(false);
  useImperativeHandle(ref, () => ({ toggleSize: () => setBig((b) => !b) }));
  const size = big ? CHILD_SIZE_BIG : CHILD_SIZE_SMALL;
  return <View style={[styles.child, { width: size, height: size }]} />;
}

function Parent() {
  const parentRef = useTestRef(PARENT_REF);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  position = { x, y };

  const style = useAnimatedStyle(() => {
    return { left: RANGE * x.value, top: RANGE * y.value };
  });

  return (
    <View style={styles.container}>
      <Animated.View ref={parentRef} style={[styles.parent, style]}>
        <Child ref={childHandle} />
      </Animated.View>
    </View>
  );
}

function startAnimation() {
  position!.x.value = withTiming(TARGET_X, { duration: DURATION_MS });
  position!.y.value = withTiming(TARGET_Y, { duration: DURATION_MS });
}

/**
 * Renders the parent and waits until its native view is mounted. On Android,
 * the mounted view is not readable yet when `render` resolves.
 */
async function renderParent() {
  await render(<Parent />);
  await expectEventually(
    async () =>
      (await getTestComponent(PARENT_REF).getMountedViewProps()) !== null
  ).toBe(true);
}

async function readParent() {
  const props = await getTestComponent(PARENT_REF).getMountedViewProps();
  if (props === null) {
    throw new Error('The parent view is not mounted.');
  }
  return props;
}

/**
 * Renders only the child, waits until the parent has the new size on screen and
 * returns the parent's mounted props.
 */
async function renderChildOnly(parentSize: number) {
  childHandle.current!.toggleSize();
  await expectEventually(async () => (await readParent()).height).toBe(
    parentSize,
    ComparisonMode.PIXEL
  );
  return readParent();
}

describe('React render of only a child of an animated view', () => {
  beforeEach(() => {
    childHandle = { current: null };
    position = null;
  });

  test('keeps the animated left and top of the parent in the middle of an animation', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    // The mount already writes the initial left and top to the registry
    // (ViewDescriptorsSet.add forces a style update).
    const mountTime = Date.now();
    await renderParent();
    const start = await readParent();
    expect(start.width).toBe(PARENT_SIZE_SMALL, ComparisonMode.PIXEL);

    startAnimation();
    await advanceAnimationTimer(HALF_DURATION_MS);
    const middle = await readParent();
    expect(middle.x - start.x).toBe(
      RANGE * TARGET_X * HALF_PROGRESS,
      ComparisonMode.PIXEL
    );
    expect(middle.y - start.y).toBe(
      RANGE * TARGET_Y * HALF_PROGRESS,
      ComparisonMode.PIXEL
    );

    // The clock stands still, so the animation sends no new value after the
    // child's commit: a position the commit dropped would stay on screen.
    for (const parentSize of [PARENT_SIZE_BIG, PARENT_SIZE_SMALL]) {
      const afterRender = await renderChildOnly(parentSize);
      expect(afterRender.width).toBe(parentSize, ComparisonMode.PIXEL);
      expect(afterRender.x).toBe(middle.x, ComparisonMode.PIXEL);
      expect(afterRender.y).toBe(middle.y, ComparisonMode.PIXEL);
    }
    // Once a write is older than the threshold, the settled sync can give
    // React the position, and the renders above no longer depend on
    // ReanimatedCommitHook.
    const elapsed = Date.now() - mountTime;
    if (elapsed >= SETTLE_THRESHOLD_MS) {
      throw new Error(
        `The mount and the child renders took ${elapsed} ms, so the parent may have settled before them.`
      );
    }
  });

  settledTest(
    'keeps the final left and top of the parent after the animation settled',
    async () => {
      await renderParent();
      const start = await readParent();
      expect(start.width).toBe(PARENT_SIZE_SMALL, ComparisonMode.PIXEL);

      startAnimation();
      await expectEventually(async () => (await readParent()).x - start.x).toBe(
        RANGE * TARGET_X,
        ComparisonMode.PIXEL
      );
      // The sync interval stops only after the registry entry is erased, so from
      // then on only React's own props of the parent hold left and top.
      await expectEventually(
        () => PropsRegistryGarbageCollector.intervalId !== null,
        SYNC_AND_ERASE_TIMEOUT_MS
      ).toBe(false);
      const settled = await readParent();
      expect(settled.x - start.x).toBe(RANGE * TARGET_X, ComparisonMode.PIXEL);
      expect(settled.y - start.y).toBe(RANGE * TARGET_Y, ComparisonMode.PIXEL);

      const afterRender = await renderChildOnly(PARENT_SIZE_BIG);
      expect(afterRender.width).toBe(PARENT_SIZE_BIG, ComparisonMode.PIXEL);
      expect(afterRender.x).toBe(settled.x, ComparisonMode.PIXEL);
      expect(afterRender.y).toBe(settled.y, ComparisonMode.PIXEL);
    }
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  parent: {
    alignSelf: 'flex-start',
    backgroundColor: 'black',
  },
  child: {
    margin: CHILD_MARGIN,
    backgroundColor: 'lime',
  },
});
