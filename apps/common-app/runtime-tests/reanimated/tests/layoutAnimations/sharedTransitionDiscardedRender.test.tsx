import type { JSX } from 'react';
import { StrictMode, Suspense, use } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { SharedTransition } from 'react-native-reanimated';
import {
  runOnRuntimeAsyncWithId,
  scheduleOnRN,
  UIRuntimeId,
} from 'react-native-worklets';

import {
  describe,
  expect,
  render,
  test,
  wait,
} from '../../../ReJest/RuntimeTestsApi';

const MOUNTS = 5;
const never = new Promise<void>(() => {});

describe('Shared transition of a discarded render', () => {
  test('releases the config of an instance that StrictMode discards', async () => {
    const alive = await countRetainedCallbacks((view) => (
      <StrictMode>{view}</StrictMode>
    ));
    expect(alive).toBe(0);
  });

  test('releases the config of an instance in a suspended mount', async () => {
    const alive = await countRetainedCallbacks((view) => (
      <Suspense fallback={null}>
        {view}
        <Suspends />
      </Suspense>
    ));
    expect(alive).toBe(0);
  });
});

async function countRetainedCallbacks(
  wrap: (view: JSX.Element) => JSX.Element
) {
  expect(typeof globalThis.gc).toBe('function');
  const sentinels: WeakRef<object>[] = [];
  for (let i = 0; i < MOUNTS; i++) {
    await render(
      wrap(
        <Animated.View
          sharedTransitionTag="discarded"
          sharedTransitionStyle={transitionWithSentinel(sentinels)}
          style={styles.box}
        />
      )
    );
    await render(null);
  }
  await collectBothRuntimes();
  return sentinels.filter((ref) => ref.deref() !== undefined).length;
}

function Suspends() {
  use(never);
  return null;
}

function transitionWithSentinel(sentinels: WeakRef<object>[]) {
  const sentinel = {};
  sentinels.push(new WeakRef(sentinel));
  const keep = () => sentinel;
  return SharedTransition.withCallback(() => {
    'worklet';
    scheduleOnRN(keep);
  });
}

async function collectBothRuntimes() {
  for (let round = 0; round < 4; round++) {
    globalThis.gc!();
    await runOnRuntimeAsyncWithId(UIRuntimeId, () => {
      'worklet';
      globalThis.gc!();
    });
    await render(<View key={round} />);
    await wait(100);
  }
}

const styles = StyleSheet.create({
  box: { width: 100, height: 100, backgroundColor: 'blue' },
});
