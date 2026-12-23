import { useEffect, useState } from 'react';
import { AppRegistry, Platform, StyleSheet, View } from 'react-native';
import Animated, { ReduceMotion, withTiming } from 'react-native-reanimated';

import RuntimeTestObserver from '../../../../ReJest/native/NativeRuntimeTestObserver';
import {
  describe,
  expect,
  expectEventually,
  getTestComponent,
  notify,
  test,
  useTestRef,
  waitForNotification,
} from '../../../../ReJest/RuntimeTestsApi';

const iosTest = Platform.OS === 'ios' ? test : test.skip;

const SCENE_NAME = 'RuntimeTestsRootExitScene';
const EXIT_STARTED = 'root exit started';

let startExit: (keepSibling: boolean) => void;

describe('exiting view at the root of a stopped surface', () => {
  iosTest('leaves the view registry with the surface', () =>
    checkSurfaceStop(true)
  );
  iosTest('leaves the registry when the root has only an exiting child', () =>
    checkSurfaceStop(false)
  );
});

async function checkSurfaceStop(keepSibling: boolean) {
  const observer = RuntimeTestObserver!;
  const rootTag = await observer.startSurface(SCENE_NAME);
  let siblingTag: number;
  let exitingTag: number;
  try {
    await waitForNotification(SCENE_NAME);
    siblingTag = getTestComponent('sibling').getTag();
    exitingTag = getTestComponent('exiting').getTag();
    await expectEventually(() => hasComponentView(siblingTag)).toBe(true);
    startExit(keepSibling);
    await waitForNotification(EXIT_STARTED);
    await expectEventually(() => hasComponentView(siblingTag)).toBe(
      keepSibling
    );
    expect(await hasComponentView(exitingTag)).toBe(true);
    await observer.startUnmountRecording();
  } finally {
    await observer.stopSurface(rootTag);
  }

  let unmounts;
  try {
    if (keepSibling) {
      await expectEventually(() => hasComponentView(siblingTag)).toBe(false);
      expect(await hasComponentView(exitingTag)).toBe(false);
    } else {
      await expectEventually(() => hasComponentView(exitingTag), 1000).toBe(
        false
      );
    }
  } finally {
    unmounts = await observer.takeUnmountRecording();
  }
  const removed = unmounts?.filter(({ childTag }) => childTag === exitingTag);
  expect(removed?.length).toBe(1);
  expect(removed?.[0]?.parentTag).toBe(rootTag);
}

AppRegistry.registerComponent(SCENE_NAME, () => RootExitScene);

function RootExitScene() {
  const [remaining, setRemaining] = useState<'both' | 'sibling' | 'none'>(
    'both'
  );
  startExit = (keepSibling) => setRemaining(keepSibling ? 'sibling' : 'none');
  const exitingRef = useTestRef('exiting');
  const siblingRef = useTestRef('sibling');
  useEffect(() => notify(SCENE_NAME), []);
  return (
    <View>
      {remaining === 'both' && (
        <Animated.View
          ref={exitingRef}
          exiting={slowFadeOut}
          style={styles.box}
        />
      )}
      {remaining !== 'none' && (
        <View ref={siblingRef} collapsable={false} style={styles.box} />
      )}
    </View>
  );
}

function slowFadeOut() {
  'worklet';
  notify(EXIT_STARTED);
  return {
    initialValues: { opacity: 1 },
    animations: {
      opacity: withTiming(0, {
        duration: 10000,
        reduceMotion: ReduceMotion.Never,
      }),
    },
  };
}

function hasComponentView(tag: number) {
  return RuntimeTestObserver!.hasComponentView(tag);
}

const styles = StyleSheet.create({
  box: { width: 50, height: 50, backgroundColor: 'blue' },
});
