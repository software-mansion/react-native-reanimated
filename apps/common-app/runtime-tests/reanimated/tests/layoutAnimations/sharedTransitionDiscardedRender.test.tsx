import type { JSX } from 'react';
import { StrictMode, Suspense, use } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, SharedTransition } from 'react-native-reanimated';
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
const COLLECTION_ROUNDS = 6;
const never = new Promise<void>(() => {});

const devTest = __DEV__ ? test : test.skip;

describe('Configs of a discarded render', () => {
  devTest(
    'releases the shared transition of a StrictMode discard',
    async () => {
      const alive = await countRetainedCallbacks(
        (callback) => (
          <Animated.View
            sharedTransitionTag="discarded"
            sharedTransitionStyle={SharedTransition.withCallback(callback)}
            style={styles.box}
          />
        ),
        (view) => <StrictMode>{view}</StrictMode>
      );
      expect(alive).toBe(0);
    }
  );

  test('releases the shared transition of a suspended mount', async () => {
    const alive = await countRetainedCallbacks(
      (callback) => (
        <Animated.View
          sharedTransitionTag="discarded"
          sharedTransitionStyle={SharedTransition.withCallback(callback)}
          style={styles.box}
        />
      ),
      suspendedMount
    );
    expect(alive).toBe(0);
  });

  test('releases the entering animation of a suspended mount', async () => {
    const alive = await countRetainedCallbacks(
      (callback) => (
        <Animated.View
          entering={FadeIn.withCallback(callback)}
          style={styles.box}
        />
      ),
      suspendedMount
    );
    expect(alive).toBe(0);
  });
});

async function countRetainedCallbacks(
  view: (callback: () => void) => JSX.Element,
  wrap: (view: JSX.Element) => JSX.Element
) {
  expect(typeof globalThis.gc).toBe('function');
  const sentinels: WeakRef<object>[] = [];
  for (let i = 0; i < MOUNTS; i++) {
    await render(wrap(view(callbackWithSentinel(sentinels))));
    await render(null);
  }
  for (let round = 0; round < COLLECTION_ROUNDS; round++) {
    await collectBothRuntimes();
    await pullMountingTransaction(round);
  }
  return sentinels.filter((ref) => ref.deref() !== undefined).length;
}

function suspendedMount(view: JSX.Element) {
  return (
    <Suspense fallback={null}>
      {view}
      <Suspends />
    </Suspense>
  );
}

function callbackWithSentinel(sentinels: WeakRef<object>[]) {
  const sentinel = {};
  sentinels.push(new WeakRef(sentinel));
  const keep = () => sentinel;
  return () => {
    'worklet';
    scheduleOnRN(keep);
  };
}

async function collectBothRuntimes() {
  globalThis.gc!();
  await runOnRuntimeAsyncWithId(UIRuntimeId, () => {
    'worklet';
    globalThis.gc!();
  });
}

async function pullMountingTransaction(round: number) {
  await render(<View key={round} />);
  await wait(100);
}

function Suspends() {
  use(never);
  return null;
}

const styles = StyleSheet.create({
  box: { width: 100, height: 100, backgroundColor: 'blue' },
});
