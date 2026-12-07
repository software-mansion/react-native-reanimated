import { LayoutAnimation, Platform, StyleSheet, View } from 'react-native';
import Animated, { FadeOut, LinearTransition } from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  isViewMountedNatively,
  render,
  test,
  useTestRef,
  wait,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';

const NARROW = 100;
const WIDE = 200;
const LAYOUT_MS = 1000;
const EXITING_MS = 3000;
const UNMOUNT_DELAY_MS = 300;
const CHILD = 'child';

type ExitingView = 'none' | 'parent' | 'child';

const styles = StyleSheet.create({
  parent: { alignSelf: 'flex-start', padding: 8 },
  child: { height: 50, backgroundColor: 'tomato' },
});

function Child({ wide, exiting }: { wide: boolean; exiting: boolean }) {
  const ref = useTestRef(CHILD);
  return (
    <Animated.View
      ref={ref}
      layout={LinearTransition.duration(LAYOUT_MS)}
      exiting={exiting ? FadeOut.duration(EXITING_MS) : undefined}
      style={[styles.child, { width: wide ? WIDE : NARROW }]}
    />
  );
}

function Parent({ wide, exiting }: { wide: boolean; exiting: ExitingView }) {
  const child = <Child wide={wide} exiting={exiting === 'child'} />;
  return exiting === 'parent' ? (
    <Animated.View exiting={FadeOut.duration(EXITING_MS)} style={styles.parent}>
      {child}
    </Animated.View>
  ) : (
    <View collapsable={false} style={styles.parent}>
      {child}
    </View>
  );
}

async function unmountDuringLayoutAnimation(exiting: ExitingView) {
  await render(<Parent wide={false} exiting={exiting} />);
  await waitForFrames();
  const childTag = getTestComponent(CHILD).getTag();

  LayoutAnimation.configureNext({
    duration: LAYOUT_MS,
    update: { type: LayoutAnimation.Types.linear },
  });
  await render(<Parent wide exiting={exiting} />);
  await wait(UNMOUNT_DELAY_MS);
  await render(null);
  return childTag;
}

function mountedWidth(tag: number) {
  return runOnUIBlocking(() => {
    'worklet';
    return global._obtainMountedViewProps(tag, false)?.width ?? null;
  });
}

// React Native's LayoutAnimation runs on Android only behind the `enableLayoutAnimationsOnAndroid`
// feature flag.
(Platform.OS === 'ios' ? describe : describe.skip)(
  'Layout transition of a view whose parent unmounts during React Native LayoutAnimation',
  () => {
    test('removes the view', async () => {
      const childTag = await unmountDuringLayoutAnimation('none');
      await wait(LAYOUT_MS);

      expect(await isViewMountedNatively(childTag)).toBe(false);
    });

    test.each([['parent'], ['child']] as const)(
      'finishes the layout transition while the ${0} exits',
      async ([exiting]) => {
        const childTag = await unmountDuringLayoutAnimation(exiting);
        await wait(LAYOUT_MS + UNMOUNT_DELAY_MS);

        expect(await mountedWidth(childTag)).toBe(WIDE, ComparisonMode.PIXEL);
      }
    );
  }
);
