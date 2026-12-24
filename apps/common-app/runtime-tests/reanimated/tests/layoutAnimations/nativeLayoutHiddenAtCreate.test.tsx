import type { ComponentRef } from 'react';
import React, { Activity, Suspense, useLayoutEffect, useState } from 'react';
import { findNodeHandle, Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import {
  describe,
  expect,
  render,
  test,
  wait,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import { growthOf, settledRead } from './nativeLayoutLifecycleKit';
import {
  afterMountOf,
  callbackOf,
  hasNativeLayoutRoute,
  isHostEvent,
  resetCallbacks,
  sampleOpacity,
  summarize,
  takeTrace,
  waitForCallbacks,
} from './nativeLayoutTestKit';
import type { TraceEvent } from './nativeLayoutTestKit';

type AtCreate = 'suspense' | 'activity' | 'removal';

const HIDDEN_MS = [150, 20];
const REPEATS = 3;
const REVEAL_FRAMES = 2;
const ENTERING_MS = 600;
const FIRST_OPACITY_LIMIT = 0.5;
const MOUNTS_HIDDEN_VIEWS = Platform.OS === 'android';
const ENTERING = FadeIn.duration(ENTERING_MS).withCallback(
  callbackOf('entering')
);

describe('native layout hidden at the create', () => {
  if (!hasNativeLayoutRoute) {
    return;
  }

  const hideTest = MOUNTS_HIDDEN_VIEWS ? test.skip : test;
  for (const hide of ['suspense', 'activity'] as const) {
    for (const hiddenMs of HIDDEN_MS) {
      for (let repeat = 0; repeat < REPEATS; repeat++) {
        hideTest(
          `a ${hide} hide at the create, hidden ${hiddenMs} ms: the reveal fades the view in natively, and the entering callback gets true (${repeat})`,
          async () => {
            await takeTrace();
            resetCallbacks();
            await render(<Scene atCreate={hide} />);
            await wait(hiddenMs);
            const hiddenEvents = await takeTrace();
            revealScene();
            await waitForFrames(REVEAL_FRAMES);
            const tag = tagOfBox();
            const first = await afterMountOf(() => sampleOpacity(tag));

            expect(await waitForCallbacks(['entering:true'])).toBe('');
            const last = await sampleOpacity(tag);
            const traceOf = (events: TraceEvent[]) =>
              summarize(
                events.filter(
                  (event) => event.tag === tag && isHostEvent(event)
                )
              );
            expect(traceOf(hiddenEvents)).toBe('');
            expect(first.presentation).toBeWithinRange(0, FIRST_OPACITY_LIMIT);
            expect(last.presentation).toBe(1);
            expect(
              traceOf(await takeTrace()).includes('TrackStarted:Opacity')
            ).toBe(true);
            await render(null);
          }
        );
      }
    }
  }

  for (const atCreate of ['removal', 'suspense', 'activity'] as const) {
    const name =
      atCreate === 'removal'
        ? 'a view that React removes before its first mount'
        : `a view that a ${atCreate} hide at the create keeps hidden until React removes it`;
    test(`${name} leaves no layout animation config`, async () => {
      const caseName = `hidden at the create, ${atCreate}`;
      const before = await settledRead(caseName, 'before');

      await render(<Scene atCreate={atCreate} />);
      await wait(HIDDEN_MS[0]);
      removeBox();
      const after = await settledRead(caseName, 'after');

      expect(growthOf(before, after)).toBe('');
    });
  }
});

const boxRef = React.createRef<ComponentRef<typeof View>>();
const gate = { isPending: false, promise: Promise.resolve(), open: () => {} };
let setIsHidden: (isHidden: boolean) => void = () => {};
let setHasBox: (hasBox: boolean) => void = () => {};

function closeGate() {
  gate.isPending = true;
  gate.promise = new Promise<void>((resolve) => {
    gate.open = () => {
      gate.isPending = false;
      resolve();
    };
  });
}

function tagOfBox() {
  const tag = findNodeHandle(boxRef.current);
  if (tag === null || tag === undefined) {
    throw new Error('The box has no view after the reveal.');
  }
  return tag;
}

function revealScene() {
  gate.open();
  setIsHidden(false);
}

function removeBox() {
  setHasBox(false);
}

function Scene({ atCreate }: { atCreate: AtCreate }) {
  const [hasBox, setHasBoxState] = useState(true);
  const [isHidden, setIsHiddenState] = useState(false);
  setHasBox = setHasBoxState;
  setIsHidden = setIsHiddenState;
  useLayoutEffect(() => {
    if (atCreate === 'removal') {
      setHasBoxState(false);
      return;
    }
    if (atCreate === 'suspense') {
      closeGate();
    }
    setIsHiddenState(true);
  }, [atCreate]);
  return (
    <View style={styles.scene}>
      <Suspense fallback={<View style={styles.fallback} />}>
        {atCreate === 'suspense' && isHidden && <SuspendGate />}
        <Activity
          mode={atCreate === 'activity' && isHidden ? 'hidden' : 'visible'}>
          {hasBox && <Box />}
        </Activity>
      </Suspense>
    </View>
  );
}

function SuspendGate() {
  if (gate.isPending) {
    // eslint-disable-next-line typescript/only-throw-error
    throw gate.promise;
  }
  return null;
}

function Box() {
  return <Animated.View ref={boxRef} entering={ENTERING} style={styles.box} />;
}

const styles = StyleSheet.create({
  scene: { width: 300, height: 120 },
  box: { width: 50, height: 50, backgroundColor: 'teal' },
  fallback: { width: 10, height: 10, backgroundColor: 'gray' },
});
