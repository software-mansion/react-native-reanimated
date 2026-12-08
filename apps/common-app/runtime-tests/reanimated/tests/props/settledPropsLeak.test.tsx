// Guards #10140 (settled style values leaking into a wrapped component's
// top-level props) and the non-synchronous path of #10339 (the color staying
// red while the text counts up). The synchronous path of #10339 stays a manual
// check on SettledPropsLeakExample: IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS is off here.

import type { ComponentRef } from 'react';
import { forwardRef, useEffect } from 'react';
import type { TextInputProps, ViewStyle } from 'react-native';
import { StyleSheet, TextInput, View } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import {
  describe,
  expect,
  expectEventually,
  getTestComponent,
  mockAnimationTimer,
  notify,
  recordAnimationUpdates,
  render,
  stopRecordingAnimationUpdates,
  test,
  unmockAnimationTimer,
  useTestRef,
  wait,
  waitForFrames,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';
import type { SingleViewSnapshot } from '../../../ReJest/TestRunner/UpdatesContainer';
import { ComparisonMode } from '../../../ReJest/types';
import { convertDecimalColor } from '../../../ReJest/utils/util';

const BOX_REF = 'SETTLED_PROPS_LEAK_BOX';
const FAST_REF = 'SETTLED_PROPS_LEAK_FAST';
const SLOW_REF = 'SETTLED_PROPS_LEAK_SLOW';
const FRAMES_DONE = 'SETTLED_PROPS_LEAK_FRAMES_DONE';
const SETTLE_DONE = 'SETTLED_PROPS_LEAK_SETTLE_DONE';
const FAST_DONE = 'SETTLED_PROPS_LEAK_FAST_DONE';
const SLOW_DONE = 'SETTLED_PROPS_LEAK_SLOW_DONE';

const FROM_COLOR = '#ff0000';
const TO_COLOR = '#00ff00';
const FRAME_INTERVAL_MS = 16;

// SETTLED_ANIMATION_THRESHOLD_MS in ReanimatedModuleProxy::getSettledUpdates
// and FLUSH_INTERVAL_MS in PropsRegistryGarbageCollector.native.ts.
const SETTLE_THRESHOLD_MS = 1000;
const FLUSH_INTERVAL_MS = 500;
// The sync render comes at most SETTLE_THRESHOLD_MS + FLUSH_INTERVAL_MS after
// the last frame. Doubled for a slow emulator.
const SYNC_TIMEOUT_MS = 2 * (SETTLE_THRESHOLD_MS + FLUSH_INTERVAL_MS);
// A second sync or a revert after a render would show up within one settle
// threshold and one flush. One more flush is added as a margin.
const QUIET_PERIOD_MS = SETTLE_THRESHOLD_MS + 2 * FLUSH_INTERVAL_MS;

// The fast box gets its sync render by 1.8 s (duration + threshold + flush),
// so the slow box must still animate well past that.
const FAST_DURATION_MS = 300;
const SLOW_DURATION_MS = 4000;

type Mode = 'hooks' | 'inline' | 'styleOnly';
type ReceivedProps = Record<string, unknown> & { style?: unknown };

type BoxProps = TextInputProps & {
  onProps: (props: ReceivedProps) => void;
};

const Box = forwardRef<ComponentRef<typeof TextInput>, BoxProps>(
  ({ onProps, ...props }, ref) => {
    onProps(props as ReceivedProps);
    return <TextInput ref={ref} editable={false} {...props} />;
  }
);

const AnimatedBox = Animated.createAnimatedComponent(Box);

type TestBoxProps = {
  refName: string;
  durationMs: number;
  generation: number;
  mode: Mode;
  notification: string;
  onProps: (props: ReceivedProps) => void;
};

// One box of the screen: its own progress animates the background color from
// red to lime and the text from 0 to 100.
function TestBox({
  refName,
  durationMs,
  generation,
  mode,
  notification,
  onProps,
}: TestBoxProps) {
  const ref = useTestRef(refName);
  const progress = useSharedValue(0);

  const text = useDerivedValue(() => `${Math.round(progress.value * 100)}`);
  const backgroundColor = useDerivedValue(() =>
    interpolateColor(progress.value, [0, 1], [FROM_COLOR, TO_COLOR])
  );

  const animatedStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(
      progress.value,
      [0, 1],
      [FROM_COLOR, TO_COLOR]
    ),
  }));

  const animatedProps = useAnimatedProps(() => ({
    text: text.value,
    defaultValue: text.value,
  }));

  useEffect(() => {
    progress.value = withTiming(1, { duration: durationMs }, (finished) => {
      if (finished) {
        notify(notification);
      }
    });
  }, [durationMs, notification, progress]);

  // `generation` changes a native prop, so a new render always commits.
  const testID = `${refName}-${generation}`;

  if (mode === 'inline') {
    return (
      <AnimatedBox
        ref={ref}
        testID={testID}
        style={[styles.box, { backgroundColor }]}
        // @ts-expect-error `text` is the native prop backing TextInput's value
        text={text}
        defaultValue={text}
        onProps={onProps}
      />
    );
  }
  return (
    <AnimatedBox
      ref={ref}
      testID={testID}
      style={[styles.box, animatedStyle]}
      animatedProps={mode === 'hooks' ? animatedProps : undefined}
      onProps={onProps}
    />
  );
}

function SettledBox(props: Omit<TestBoxProps, 'refName'>) {
  return (
    <View style={styles.container}>
      <TestBox refName={BOX_REF} {...props} />
    </View>
  );
}

// The two boxes of one row of the screen, with durations that make them overlap.
function FastAndSlowBoxes({
  mode,
  onFastProps,
  onSlowProps,
}: {
  mode: Mode;
  onFastProps: (props: ReceivedProps) => void;
  onSlowProps: (props: ReceivedProps) => void;
}) {
  return (
    <View style={[styles.container, styles.row]}>
      <TestBox
        refName={FAST_REF}
        durationMs={FAST_DURATION_MS}
        generation={0}
        mode={mode}
        notification={FAST_DONE}
        onProps={onFastProps}
      />
      <TestBox
        refName={SLOW_REF}
        durationMs={SLOW_DURATION_MS}
        generation={0}
        mode={mode}
        notification={SLOW_DONE}
        onProps={onSlowProps}
      />
    </View>
  );
}

function colorOf(value: unknown): string {
  return typeof value === 'number' ? convertDecimalColor(value) : String(value);
}

function greenOf(color: string): number {
  return parseInt(color.slice(3, 5), 16);
}

function flatStyleOf(props: ReceivedProps): ViewStyle {
  return (StyleSheet.flatten(props.style as ViewStyle) ?? {}) as ViewStyle;
}

// Compares against a sorted copy, so a failure reports the values.
function expectNonDecreasing(values: number[], what: string) {
  const sorted = [...values].sort((a, b) => a - b);
  expect(`${what}: ${JSON.stringify(values)}`).toBe(
    `${what}: ${JSON.stringify(sorted)}`
  );
}

async function mountedColor(refName = BOX_REF): Promise<string | undefined> {
  return (await getTestComponent(refName).getMountedViewProps())
    ?.backgroundColor;
}

// Reads the mounted view once per frame until `finished` settles, and passes
// on its rejection. #10339 showed only on the mounted view.
async function sampleMountedColors(
  finished: Promise<unknown>,
  refName = BOX_REF
) {
  let done = false;
  const ended = finished.finally(() => {
    done = true;
  });
  const samples: string[] = [];
  while (!done) {
    const color = await mountedColor(refName);
    if (color !== undefined) {
      samples.push(color);
    }
    await waitForFrames(1);
  }
  await ended;
  return samples;
}

function isBetween(color: string) {
  const green = greenOf(color);
  return green > 0 && green < 255;
}

async function recordFrames(mode: Mode, durationMs: number) {
  await mockAnimationTimer();
  const updatesContainer = await recordAnimationUpdates();

  await render(
    <SettledBox
      durationMs={durationMs}
      generation={0}
      mode={mode}
      notification={FRAMES_DONE}
      onProps={() => {}}
    />
  );
  const mountedColors = await sampleMountedColors(
    waitForNotification(FRAMES_DONE)
  );

  // Operations sent to `_updateProps` carry no view tag, so the recorder files
  // every update under -1 (see the TODO in TestsOfTestingFramework.test.tsx).
  // Only the box animates, so all updates are its own.
  const jsUpdates = await updatesContainer.getUpdates();
  const nativeSnapshots = await updatesContainer.getNativeSnapshots();
  await stopRecordingAnimationUpdates();
  await unmockAnimationTimer();

  return { jsUpdates, nativeSnapshots, mountedColors };
}

function colorFrames(
  jsUpdates: SingleViewSnapshot,
  nativeSnapshots: SingleViewSnapshot
) {
  const indices = jsUpdates
    .map((update, index) => ('backgroundColor' in update ? index : -1))
    .filter((index) => index >= 0);
  return {
    js: indices.map((index) => colorAt(jsUpdates, index)),
    native: indices.map((index) => colorAt(nativeSnapshots, index)),
  };
}

function colorAt(frames: SingleViewSnapshot, index: number): string {
  return colorOf(
    (frames[index] as { backgroundColor?: unknown } | undefined)
      ?.backgroundColor
  );
}

function textFrames(jsUpdates: SingleViewSnapshot): number[] {
  return jsUpdates
    .filter((update) => 'text' in update)
    .map((update) => Number((update as { text?: unknown }).text));
}

const STYLE_KEYS = ['backgroundColor'];
const PROP_KEYS = ['text', 'defaultValue'];

function keysIn(from: object, keys: string[]): string {
  return keys.filter((key) => key in from).join(',');
}

function expectSettledProps(props: ReceivedProps, mode: Mode) {
  const style = flatStyleOf(props);
  expect(colorOf(style.backgroundColor)).toBe(TO_COLOR, ComparisonMode.COLOR);
  expect(keysIn(props, STYLE_KEYS)).toBe('');
  if (mode === 'styleOnly') {
    return;
  }
  expect(props.text as string).toBe('100');
  expect(props.defaultValue as string).toBe('100');
  expect(keysIn(style, PROP_KEYS)).toBe('');
}

function leakingRenders(received: ReceivedProps[]) {
  return received.filter((props) => keysIn(props, STYLE_KEYS) !== '').length;
}

// Waits for the render that the settled props sync sends after `before`
// renders, instead of a fixed delay.
async function expectSyncRender(received: ReceivedProps[], before: number) {
  await expectEventually(
    () => received.length,
    SYNC_TIMEOUT_MS
  ).toBeWithinRange(before + 1, Number.MAX_SAFE_INTEGER);
}

const cases = [
  {
    description: 'useAnimatedStyle and useAnimatedProps, 300 ms',
    mode: 'hooks' as const,
    durationMs: 300,
  },
  {
    description: 'useAnimatedStyle and useAnimatedProps, 1000 ms',
    mode: 'hooks' as const,
    durationMs: 1000,
  },
  {
    description: 'inline shared values in style and props, 300 ms',
    mode: 'inline' as const,
    durationMs: 300,
  },
  {
    description: 'inline shared values in style and props, 1000 ms',
    mode: 'inline' as const,
    durationMs: 1000,
  },
  {
    description: 'useAnimatedStyle only, 300 ms',
    mode: 'styleOnly' as const,
    durationMs: 300,
  },
  {
    description: 'useAnimatedStyle only, 1000 ms',
    mode: 'styleOnly' as const,
    durationMs: 1000,
  },
];

describe('settled animated style and props of a wrapped component', () => {
  test.each(cases)(
    '${description} - the color and the text animate frame by frame and settle',
    async ({ mode, durationMs }) => {
      const { jsUpdates, nativeSnapshots, mountedColors } = await recordFrames(
        mode,
        durationMs
      );
      const minFrames = Math.floor(durationMs / FRAME_INTERVAL_MS / 2);

      const colors = colorFrames(jsUpdates, nativeSnapshots);
      expect(colors.js.length >= minFrames).toBe(true);
      // The shadow tree follows JS one frame behind.
      for (let i = 1; i < colors.js.length; i++) {
        expect(colors.native[i]).toBe(colors.js[i - 1], ComparisonMode.COLOR);
      }
      expectNonDecreasing(colors.js.map(greenOf), 'JS color progress');
      expectNonDecreasing(colors.native.map(greenOf), 'native color progress');
      expect(colors.native.some(isBetween)).toBe(true);
      // Covers the mount layer only, not the synchronous path of #10339.
      expectNonDecreasing(mountedColors.map(greenOf), 'mounted color progress');
      // Sampling starts after `render`, so on a slow device every sample of a
      // 300 ms animation (about 19 frames) can come after its end.
      if (durationMs >= 1000) {
        expect(mountedColors.some(isBetween)).toBe(true);
      }
      expect(colors.js[colors.js.length - 1]).toBe(
        TO_COLOR,
        ComparisonMode.COLOR
      );

      const texts = textFrames(jsUpdates);
      if (mode === 'styleOnly') {
        expect(texts.length).toBe(0, ComparisonMode.NUMBER);
      } else {
        expect(texts.length >= minFrames).toBe(true);
        expectNonDecreasing(texts, 'text');
        expect(texts[texts.length - 1]).toBe(100, ComparisonMode.NUMBER);
      }

      await expectEventually(() =>
        getTestComponent(BOX_REF).getAnimatedStyle('backgroundColor')
      ).toBe(TO_COLOR, ComparisonMode.COLOR);
    }
  );

  test.each(cases)(
    '${description} - after settle React gets the color only in style and the text only as a prop',
    async ({ mode, durationMs }) => {
      const received: ReceivedProps[] = [];
      const onProps = (props: ReceivedProps) => {
        received.push(props);
      };
      const renderBox = (generation: number) =>
        render(
          <SettledBox
            durationMs={durationMs}
            generation={generation}
            mode={mode}
            notification={SETTLE_DONE}
            onProps={onProps}
          />
        );

      await renderBox(0);
      await waitForNotification(SETTLE_DONE);
      await expectSyncRender(received, received.length);
      expectSettledProps(received[received.length - 1], mode);
      expect(await mountedColor()).toBe(TO_COLOR, ComparisonMode.COLOR);

      const rendersBeforeRerender = received.length;
      await renderBox(1);
      expect(received.length > rendersBeforeRerender).toBe(true);
      expectSettledProps(received[received.length - 1], mode);
      await expectEventually(() => mountedColor()).toBe(
        TO_COLOR,
        ComparisonMode.COLOR
      );
      // The only fixed wait: nothing may change after the render.
      await wait(QUIET_PERIOD_MS);
      expectSettledProps(received[received.length - 1], mode);
      expect(
        await getTestComponent(BOX_REF).getAnimatedStyle('backgroundColor')
      ).toBe(TO_COLOR, ComparisonMode.COLOR);
      expect(await mountedColor()).toBe(TO_COLOR, ComparisonMode.COLOR);

      expect(leakingRenders(received)).toBe(0, ComparisonMode.NUMBER);
    }
  );

  // Settle-sync bugs often need several views, so one box settles and gets
  // its sync render while the other still animates.
  test.each([
    { description: 'useAnimatedStyle and useAnimatedProps', mode: 'hooks' },
    { description: 'inline shared values in style and props', mode: 'inline' },
    { description: 'useAnimatedStyle only', mode: 'styleOnly' },
  ] as const)(
    '${description} - a box that settles while another still animates gets its own sync render',
    async ({ mode }) => {
      const fastReceived: ReceivedProps[] = [];
      const slowReceived: ReceivedProps[] = [];
      await render(
        <FastAndSlowBoxes
          mode={mode}
          onFastProps={(props) => fastReceived.push(props)}
          onSlowProps={(props) => slowReceived.push(props)}
        />
      );

      await waitForNotification(FAST_DONE);
      await expectSyncRender(fastReceived, fastReceived.length);
      // Without this the test could pass with no overlap at all.
      const slowAtFastSync = await mountedColor(SLOW_REF);
      expect(isBetween(colorOf(slowAtFastSync))).toBe(true);
      expectSettledProps(fastReceived[fastReceived.length - 1], mode);
      expect(await mountedColor(FAST_REF)).toBe(TO_COLOR, ComparisonMode.COLOR);

      // The fast box's render neither resets nor freezes the slow box.
      const slowColors = await sampleMountedColors(
        waitForNotification(SLOW_DONE),
        SLOW_REF
      );
      expectNonDecreasing(
        [colorOf(slowAtFastSync), ...slowColors].map(greenOf),
        'slow box color after the fast box synced'
      );
      // A frozen box would repeat the color it had at the fast box's sync.
      const lastInBetween = slowColors.filter(isBetween).pop() ?? FROM_COLOR;
      expect(greenOf(lastInBetween)).toBeWithinRange(
        greenOf(colorOf(slowAtFastSync)) + 1,
        254
      );

      await expectSyncRender(slowReceived, slowReceived.length);
      expectSettledProps(slowReceived[slowReceived.length - 1], mode);
      await expectEventually(() => mountedColor(SLOW_REF)).toBe(
        TO_COLOR,
        ComparisonMode.COLOR
      );
      expectSettledProps(fastReceived[fastReceived.length - 1], mode);
      expect(await mountedColor(FAST_REF)).toBe(TO_COLOR, ComparisonMode.COLOR);

      expect(leakingRenders(fastReceived)).toBe(0, ComparisonMode.NUMBER);
      expect(leakingRenders(slowReceived)).toBe(0, ComparisonMode.NUMBER);
    }
  );
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    gap: 12,
  },
  box: {
    height: 100,
    textAlign: 'center',
    width: 100,
  },
});
