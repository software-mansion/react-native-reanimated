import { StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import RuntimeTestObserver from '../../../ReJest/native/NativeRuntimeTestObserver';
import {
  advanceAnimationTimer,
  describe,
  expect,
  getTestComponent,
  mockAnimationTimer,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';

const styles = StyleSheet.create({
  cell: {
    position: 'absolute',
    width: 40,
    height: 40,
    backgroundColor: 'red',
  },
});

const transition = LinearTransition.duration(1000);

function List({
  small,
  clipped = false,
}: {
  small: boolean;
  clipped?: boolean;
}) {
  const parent = useTestRef('parent');
  const visible = useTestRef('visible');
  const hidden = useTestRef('hidden');
  return (
    <View
      ref={parent}
      collapsable={false}
      removeClippedSubviews
      style={{ width: 100, height: clipped ? 0 : small ? 60 : 280 }}>
      <Animated.View
        ref={visible}
        layout={transition}
        style={[styles.cell, { top: small ? 0 : 200 }]}
      />
      <Animated.View
        ref={hidden}
        layout={transition}
        style={[styles.cell, { top: small ? 320 : 420 }]}
      />
    </View>
  );
}

describe('Subview clipping', () => {
  test('allows clipping after the animation ends', async () => {
    const observer = await mountList();
    const visible = getTestComponent('visible').getTag();
    const parent = getTestComponent('parent').getTag();
    await render(<List small />);
    await waitForFrames(4);
    await advanceAnimationTimer(1100);
    await waitForFrames(4);
    expect(await observer.observeParent(visible)).toBe(parent);
    await render(<List small clipped />);
    await waitForFrames(4);
    expect(await observer.observeParent(visible)).toBe(null);
    await render(<List small />);
    await waitForFrames(4);
    expect(await observer.observeParent(visible)).toBe(parent);
  });

  test('keeps an attached cell while its parent shrinks', async () => {
    const observer = await mountList();
    const parent = getTestComponent('parent').getTag();
    const visible = getTestComponent('visible').getTag();
    expect(await observer.observeParent(visible)).toBe(parent);
    await render(<List small />);
    await waitForFrames(4);
    expect(await observer.observeParent(visible)).toBe(parent);
    await advanceAnimationTimer(100);
    expect(await observer.observeParent(visible)).toBe(parent);
    await advanceAnimationTimer(1100);
    expect(await observer.observeParent(visible)).toBe(parent);
  });

  test('leaves a clipped cell detached while it stays outside', async () => {
    const observer = await mountList();
    const hidden = getTestComponent('hidden').getTag();
    expect(await observer.observeParent(hidden)).toBe(null);
    await render(<List small />);
    await waitForFrames(4);
    expect(await observer.observeParent(hidden)).toBe(null);
    await advanceAnimationTimer(100);
    expect(await observer.observeParent(hidden)).toBe(null);
    await advanceAnimationTimer(1100);
    expect(await observer.observeParent(hidden)).toBe(null);
  });
});

async function mountList() {
  if (!RuntimeTestObserver) {
    throw new Error('This test needs the native runtime test observer.');
  }
  await mockAnimationTimer({ autoAdvance: false });
  await render(<List small={false} />);
  await waitForFrames(4);
  return RuntimeTestObserver;
}
