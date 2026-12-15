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

let removeExitingView = () => {};

describe('exiting view at the root of a stopped surface', () => {
  iosTest('leaves the view registry with the surface', async () => {
    const rootTag = await RuntimeTestObserver!.startSurface(SCENE_NAME);
    let siblingTag: number;
    let exitingTag: number;
    try {
      await waitForNotification(SCENE_NAME);
      siblingTag = getTestComponent('sibling').getTag();
      exitingTag = getTestComponent('exiting').getTag();
      await expectEventually(() => hasComponentView(siblingTag)).toBe(true);
      removeExitingView();
      await waitForNotification(EXIT_STARTED);
      expect(await hasComponentView(exitingTag)).toBe(true);
    } finally {
      await RuntimeTestObserver!.stopSurface(rootTag);
    }

    await expectEventually(() => hasComponentView(siblingTag)).toBe(false);
    expect(await hasComponentView(exitingTag)).toBe(false);
  });
});

AppRegistry.registerComponent(SCENE_NAME, () => RootExitScene);

function RootExitScene() {
  const [isExitingViewMounted, setIsExitingViewMounted] = useState(true);
  removeExitingView = () => setIsExitingViewMounted(false);
  const exitingRef = useTestRef('exiting');
  const siblingRef = useTestRef('sibling');
  useEffect(() => notify(SCENE_NAME), []);
  return (
    <View>
      {isExitingViewMounted && (
        <Animated.View
          ref={exitingRef}
          exiting={slowFadeOut}
          style={styles.box}
        />
      )}
      <View ref={siblingRef} collapsable={false} style={styles.box} />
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
