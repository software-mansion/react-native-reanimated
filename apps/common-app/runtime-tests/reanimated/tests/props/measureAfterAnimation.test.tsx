import type { ComponentRef, RefObject } from 'react';
import { createRef } from 'react';
import { findNodeHandle, Platform, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Animated, {
  cancelAnimation,
  getStaticFeatureFlag,
  makeMutable,
  useAnimatedStyle,
  useEvent,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import RuntimeTestObserver from '../../../ReJest/native/NativeRuntimeTestObserver';
import {
  describe,
  expect,
  expectEventually,
  notify,
  render,
  test,
  waitForFrames,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';
import { withTimeout } from '../../../ReJest/utils/waitFor';

const NOTIFICATION_NAME = 'MEASURE_AFTER_ANIMATION_FINISHED';
const TRANSLATION = 200;
const MEASURE_TIMEOUT_MS = 500;
const touchTest =
  RuntimeTestObserver &&
  !getStaticFeatureFlag('USE_ANIMATION_BACKEND') &&
  (Platform.OS === 'android'
    ? getStaticFeatureFlag('ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS')
    : Platform.OS === 'ios' &&
      getStaticFeatureFlag('IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS'))
    ? test
    : test.skip;

describe('measure during an animation', () => {
  touchTest.each([false, true])(
    'a touch commits the current position (touch worklet: %p)',
    async (withHandler) => {
      const viewRef = createRef<ComponentRef<typeof View>>();
      const translateY = makeMutable(0);
      const opacity = makeMutable(1);
      await render(
        <TranslatedBox
          viewRef={viewRef}
          translateY={translateY}
          opacity={opacity}
          width={100}
          withHandler={withHandler}
        />
      );
      const startPageY = await measurePageY(viewRef.current);
      const tag = findNodeHandle(viewRef.current);
      if (typeof tag !== 'number' || !RuntimeTestObserver) {
        throw new Error('No mounted touch target');
      }
      try {
        await runOnUIBlocking(() => {
          'worklet';
          move(translateY, TRANSLATION);
        });
        await waitForFrames(6);
        await RuntimeTestObserver.emitTouchStart(tag);
        const endPageY = await measurePageY(viewRef.current);
        const from = withHandler ? TRANSLATION + 40 : TRANSLATION;
        expect(endPageY - startPageY).toBeWithinRange(from - 0.5, from + 10.5);
      } finally {
        cancelAnimation(translateY);
      }
    }
  );
});

describe('measure after an animation', () => {
  test.each([
    { name: 'after the last write', loop: false, rerender: false },
    { name: 'while opacity keeps changing', loop: true, rerender: false },
    { name: 'during a React update', loop: false, rerender: true },
  ])(
    'measure returns the final transform ${name}',
    async ({ loop, rerender }) => {
      const viewRef = createRef<ComponentRef<typeof View>>();
      const translateY = makeMutable(0);
      const opacity = makeMutable(1);
      const show = (width: number) =>
        render(
          <TranslatedBox
            viewRef={viewRef}
            translateY={translateY}
            opacity={opacity}
            width={width}
          />
        );
      await show(100);
      const startPageY = await measurePageY(viewRef.current);
      try {
        await runOnUIBlocking(() => {
          'worklet';
          if (loop) {
            opacity.value = withRepeat(
              withTiming(0.5, { duration: 500 }),
              -1,
              true
            );
          }
          translateY.value = withTiming(
            TRANSLATION,
            { duration: 200 },
            (finished) => {
              if (finished) {
                notify(NOTIFICATION_NAME);
              }
            }
          );
        });
        await waitForNotification(NOTIFICATION_NAME);
        if (rerender) {
          await show(120);
        }
        await expectTranslation(viewRef, startPageY, TRANSLATION);
      } finally {
        cancelAnimation(opacity);
        cancelAnimation(translateY);
      }
    }
  );

  test('a native commit keeps the reset of a CSS animation without fill', async () => {
    const parentRef = createRef<ComponentRef<typeof View>>();
    const viewRef = createRef<ComponentRef<typeof View>>();
    const show = (paused: boolean) =>
      render(
        <View ref={parentRef} collapsable={false}>
          <Animated.View
            ref={viewRef}
            style={{
              width: 100,
              height: 100,
              animationName: {
                from: { transform: [{ translateY: TRANSLATION }] },
                to: { transform: [{ translateY: TRANSLATION * 2 }] },
              },
              animationDuration: 200,
              animationFillMode: 'none',
              animationPlayState: paused ? 'paused' : 'running',
            }}
            onCSSAnimationEnd={() => {
              parentRef.current!.setNativeProps({ style: { opacity: 0.9 } });
              notify(NOTIFICATION_NAME);
            }}
          />
        </View>
      );

    await show(true);
    const origin = await measurePageY(parentRef.current);
    await expectTranslation(viewRef, origin, TRANSLATION);
    await show(false);
    await waitForNotification(NOTIFICATION_NAME);
    await expectTranslation(viewRef, origin, 0);
  });
});

function move(translateY: SharedValue<number>, from: number) {
  'worklet';
  translateY.value = from;
  translateY.value = withRepeat(
    withTiming(from + 10, { duration: 500 }),
    -1,
    true
  );
}

function TranslatedBox({
  viewRef,
  translateY,
  opacity,
  width,
  withHandler = false,
}: {
  viewRef: RefObject<ComponentRef<typeof View> | null>;
  translateY: SharedValue<number>;
  opacity: SharedValue<number>;
  width: number;
  withHandler?: boolean;
}) {
  const translation = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const onTouchStart = useEvent(() => {
    'worklet';
    move(translateY, TRANSLATION + 40);
  }, ['onTouchStart']);
  return (
    <View style={{ flex: 1 }}>
      <Animated.View
        ref={viewRef}
        onTouchStart={withHandler ? onTouchStart : undefined}
        style={[{ width, height: 100 }, translation, fade]}
      />
    </View>
  );
}

function expectTranslation(
  viewRef: RefObject<ComponentRef<typeof View> | null>,
  origin: number,
  translation: number
) {
  return expectEventually(
    async () => (await measurePageY(viewRef.current)) - origin,
    MEASURE_TIMEOUT_MS
  ).toBe(translation, ComparisonMode.PIXEL);
}

function measurePageY(view: ComponentRef<typeof View> | null) {
  if (view === null) {
    throw new Error('The translated view did not mount');
  }
  return withTimeout(
    new Promise<number>((resolve) => {
      view.measure((_x, _y, _width, _height, _pageX, pageY) => resolve(pageY));
    }),
    { description: 'the translated view to report its position' }
  );
}
