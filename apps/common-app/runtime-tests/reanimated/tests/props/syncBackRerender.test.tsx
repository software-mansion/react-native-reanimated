import type { ComponentRef } from 'react';
import { forwardRef, useEffect } from 'react';
import type {
  ImageProps,
  ImageStyle,
  StyleProp,
  ViewProps,
  ViewStyle,
} from 'react-native';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import Animated, {
  DynamicColorIOS,
  PlatformColor,
  processColor,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import {
  beforeEach,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import type { ValidPropNames } from '../../../ReJest/types';
import { ComparisonMode } from '../../../ReJest/types';
import {
  leakingRegistries,
  NO_LEAKS,
} from '../../../ReJest/utils/registriesLeakCheck';

const BOX_REF = 'SYNC_BACK_RERENDER_BOX';

// Settle threshold (1000 ms) + GC interval (500 ms) + slack for a slow emulator.
const SYNC_BACK_TIMEOUT_MS = 4000;
// Frames for a React commit to reach the mounted view before
// getMountedViewProps reads it.
const RERENDER_FRAMES = 5;

const WIDTH_OFF = 50;
const WIDTH_ON = 150;
// A wrong alpha written back to React (#8841) shows only on a color that is
// neither opaque nor fully transparent.
const HALF_TRANSPARENT_BLUE = 'rgba(0, 0, 255, 0.5)';
// Android rounds the rotation it decomposes from the matrix to 3 decimal places
// of a degree (MatrixMathHelper.roundTo3Places).
const ROTATION_TOLERANCE = 0.001;
const IMAGE_SOURCE = {
  uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR42mPQqLhDU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAFgC8ExqM5vVAAAAAElFTkSuQmCC',
};

let reactStyles: Record<string, ViewStyle> = {};
let boxRenderCount = 0;
let toggleSharedValue: (() => void) | null = null;

function toggle() {
  if (!toggleSharedValue) {
    throw new Error('The shared value toggle was not set');
  }
  toggleSharedValue();
}

function recordRender(testID: string | undefined, style: StyleProp<ViewStyle>) {
  reactStyles[testID ?? ''] = StyleSheet.flatten(style) ?? {};
  boxRenderCount += 1;
}

const Box = forwardRef<ComponentRef<typeof View>, ViewProps>((props, ref) => {
  recordRender(props.testID, props.style);
  return <View ref={ref} collapsable={false} {...props} />;
});

type ImageBoxProps = Omit<ImageProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
};

const ImageBox = forwardRef<ComponentRef<typeof Image>, ImageBoxProps>(
  ({ style, ...props }, ref) => {
    recordRender(props.testID, style);
    return (
      <Image ref={ref} style={style as StyleProp<ImageStyle>} {...props} />
    );
  }
);

const AnimatedBox = Animated.createAnimatedComponent(Box);
const AnimatedImageBox = Animated.createAnimatedComponent(ImageBox);

function useToggledValue() {
  const sv = useSharedValue(false);

  useEffect(() => {
    toggleSharedValue = () => {
      sv.value = !sv.value;
    };
  }, [sv]);

  return sv;
}

function Scenario({
  counter,
  getStyle,
  image = false,
}: {
  counter: number;
  getStyle: (on: boolean) => ViewStyle;
  image?: boolean;
}) {
  const ref = useTestRef(BOX_REF);
  const sv = useToggledValue();
  const animatedStyle = useAnimatedStyle(() => getStyle(sv.value));
  const style = [styles.box, animatedStyle];

  return (
    <View style={styles.container}>
      {image ? (
        <AnimatedImageBox
          ref={ref}
          testID={BOX_REF}
          source={IMAGE_SOURCE}
          style={style}
        />
      ) : (
        <AnimatedBox ref={ref} testID={BOX_REF} style={style} />
      )}
      <Text>Counter: {counter}</Text>
    </View>
  );
}

type Case = {
  description: string;
  getStyle: (on: boolean) => ViewStyle;
  prop?: ValidPropNames;
  target?: number | string;
  mode?: ComparisonMode;
  // The value React gets, when it differs from `target` and `getStyle(true)`.
  reactValue?: unknown;
  image?: boolean;
  // sin of the rotation the mounted view must have.
  initialRotationSin?: number;
  rotationSin?: number;
};

const dynamicColorIOSCase: Case = {
  description: 'DynamicColorIOS backgroundColor',
  getStyle: (on) => {
    'worklet';
    return {
      backgroundColor: on
        ? DynamicColorIOS({ light: 'blue', dark: 'orange' })
        : DynamicColorIOS({ light: 'green', dark: 'red' }),
    };
  },
  prop: 'backgroundColor',
};

function brightnessFilter(on: boolean): ViewStyle {
  'worklet';
  return { filter: `brightness(${on ? 0.5 : 1})` };
}

const cases: Case[] = [
  {
    description: 'width animated with withSpring',
    getStyle: (on) => {
      'worklet';
      return { width: withSpring(on ? WIDTH_ON : WIDTH_OFF) };
    },
    prop: 'width',
    target: WIDTH_ON,
    mode: ComparisonMode.PIXEL,
  },
  {
    description: 'backgroundColor',
    getStyle: (on) => {
      'worklet';
      return { backgroundColor: on ? 'blue' : 'green' };
    },
    prop: 'backgroundColor',
    target: 'blue',
    mode: ComparisonMode.COLOR,
  },
  {
    description: 'transparent backgroundColor',
    getStyle: (on) => {
      'worklet';
      return { backgroundColor: on ? 'transparent' : 'green' };
    },
    prop: 'backgroundColor',
    target: 'transparent',
    mode: ComparisonMode.COLOR,
  },
  {
    description: 'half-transparent backgroundColor',
    getStyle: (on) => {
      'worklet';
      return { backgroundColor: on ? HALF_TRANSPARENT_BLUE : 'green' };
    },
    prop: 'backgroundColor',
    target: HALF_TRANSPARENT_BLUE,
    mode: ComparisonMode.COLOR,
  },
  {
    description: 'PlatformColor backgroundColor',
    getStyle: (on) => {
      'worklet';
      return {
        backgroundColor:
          Platform.OS === 'android'
            ? PlatformColor(
                on
                  ? '@android:color/holo_blue_bright'
                  : '@android:color/holo_green_light'
              )
            : PlatformColor(on ? 'systemBlue' : 'systemGreen'),
      };
    },
    prop: 'backgroundColor',
  },
  ...(Platform.OS === 'ios' ? [dynamicColorIOSCase] : []),
  {
    description: 'boxShadow',
    getStyle: (on) => {
      'worklet';
      return {
        boxShadow: [
          {
            blurRadius: 10,
            offsetX: 10,
            offsetY: 10,
            color: on ? 'blue' : 'green',
          },
        ],
      };
    },
    prop: 'boxShadow',
    reactValue: [
      {
        blurRadius: 10,
        color: 'blue',
        offsetX: 10,
        offsetY: 10,
        spreadDistance: 0,
      },
    ],
  },
  {
    description: 'transform',
    getStyle: (on) => {
      'worklet';
      return { transform: `rotate(${on ? 30 : 0}deg)` };
    },
    reactValue: [{ rotate: '30deg' }],
    rotationSin: Math.sin(Math.PI / 6),
  },
  {
    description: 'transform reset',
    getStyle: (on) => {
      'worklet';
      return {
        transform: (on ? null : 'rotate(30deg)') as ViewStyle['transform'],
      };
    },
    reactValue: [],
    initialRotationSin: Math.sin(Math.PI / 6),
    rotationSin: 0,
  },
  {
    description: 'filter',
    getStyle: brightnessFilter,
    reactValue: [{ brightness: 0.5 }],
  },
  {
    description: 'filter on an Image',
    getStyle: brightnessFilter,
    reactValue: [{ brightness: 0.5 }],
    image: true,
  },
];

const COLOR_KEYS = new Set(['backgroundColor', 'color', 'light', 'dark']);

// Sync writes colors back as `rgba(...)` strings, so both sides are compared as
// processed colors. A color React gets as a number was never unprocessed.
function normalize(value: unknown, key?: string): unknown {
  if (key && COLOR_KEYS.has(key)) {
    if (typeof value === 'string') {
      return processColor(value);
    }
    if (typeof value === 'number') {
      return `unprocessed ${value}`;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalize(item));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, normalize((value as Record<string, unknown>)[k], k)])
    );
  }
  return value;
}

function normalizedJSON(key: string, value: unknown) {
  return JSON.stringify(normalize(value, key));
}

function reactValueOf(id: string, key: string) {
  return normalizedJSON(key, reactStyles[id]?.[key as keyof ViewStyle]);
}

// Once no registry holds the value, the next commit takes it from React alone.
async function waitForSync(
  expected: { id: string; key: string; json: string }[]
) {
  for (const { id, key, json } of expected) {
    await expectEventually(
      () => reactValueOf(id, key),
      SYNC_BACK_TIMEOUT_MS
    ).toBe(json, ComparisonMode.STRING);
  }
  await expectEventually(leakingRegistries, SYNC_BACK_TIMEOUT_MS).toBe(
    NO_LEAKS
  );
}

function expectedReactValue({ getStyle, target, reactValue }: Case) {
  const style = getStyle(true);
  const key = Object.keys(style)[0];
  const value = reactValue ?? target ?? style[key as keyof ViewStyle];
  return { key, json: normalizedJSON(key, value) };
}

async function readProp(
  prop: ValidPropNames,
  mode?: ComparisonMode,
  ref = BOX_REF
): Promise<number | string> {
  const value = await getTestComponent(ref).getAnimatedStyle(prop);
  return mode === ComparisonMode.PIXEL ? Number(value) : value;
}

// matrix[1] of a 2D rotation is the sine of its angle on both platforms.
async function readRotationSin() {
  return (await getTestComponent(BOX_REF).getTransformObservation())?.matrix[1];
}

async function expectRotationSin(sin: number, eventually = true) {
  const range = [sin - ROTATION_TOLERANCE, sin + ROTATION_TOLERANCE] as const;
  if (eventually) {
    await expectEventually(readRotationSin).toBeWithinRange(...range);
  } else {
    expect(await readRotationSin()).toBeWithinRange(...range);
  }
}

type MountedProp = 'width' | 'backgroundColor';

const MOUNTED_MODES: Record<MountedProp, ComparisonMode> = {
  width: ComparisonMode.PIXEL,
  backgroundColor: ComparisonMode.COLOR,
};

function mountedPropFor(prop?: ValidPropNames): MountedProp | undefined {
  return prop === 'width' || prop === 'backgroundColor' ? prop : undefined;
}

async function readMounted(
  prop: MountedProp,
  ref = BOX_REF
): Promise<number | string | undefined> {
  return (await getTestComponent(ref).getMountedViewProps())?.[prop];
}

const SEVERAL_BOXES = [
  { id: 'SYNC_BACK_RERENDER_BOX_BLUE', color: 'blue' },
  { id: 'SYNC_BACK_RERENDER_BOX_TRANSPARENT', color: 'transparent' },
  { id: 'SYNC_BACK_RERENDER_BOX_HALF', color: HALF_TRANSPARENT_BLUE },
];

function SeveralBox({
  id,
  color,
  sv,
}: {
  id: string;
  color: string;
  sv: SharedValue<boolean>;
}) {
  const ref = useTestRef(id);
  const animatedStyle = useAnimatedStyle(() => ({
    backgroundColor: sv.value ? color : 'green',
  }));
  return (
    <AnimatedBox ref={ref} testID={id} style={[styles.box, animatedStyle]} />
  );
}

// One shared value drives all boxes, so they settle in the same sync.
function SeveralBoxes({ counter }: { counter: number }) {
  const sv = useToggledValue();
  return (
    <View style={styles.container}>
      {SEVERAL_BOXES.map(({ id, color }) => (
        <SeveralBox key={id} id={id} color={color} sv={sv} />
      ))}
      <Text>Counter: {counter}</Text>
    </View>
  );
}

describe('sync of settled props back to React, then a React render', () => {
  beforeEach(() => {
    reactStyles = {};
    boxRenderCount = 0;
    toggleSharedValue = null;
  });

  test.each(cases)(
    'a React render after the sync keeps the settled ${description}',
    async (testCase) => {
      const {
        getStyle,
        prop,
        target,
        mode = ComparisonMode.STRING,
        image,
        initialRotationSin = 0,
        rotationSin,
      } = testCase;
      await render(<Scenario counter={0} getStyle={getStyle} image={image} />);
      const nativeBefore = prop ? await readProp(prop, mode) : undefined;
      const mountedProp = mountedPropFor(prop);
      let mountedBefore: number | string | undefined;
      if (mountedProp) {
        await expectEventually(
          async () => (await readMounted(mountedProp)) !== undefined
        ).toBe(true);
        mountedBefore = await readMounted(mountedProp);
      }

      if (rotationSin !== undefined) {
        await expectRotationSin(initialRotationSin);
      }

      toggle();
      if (rotationSin !== undefined) {
        await expectRotationSin(rotationSin);
      }
      let nativeAnimated: number | string | undefined;
      if (prop) {
        if (target !== undefined) {
          await expectEventually(() => readProp(prop, mode)).toBe(target, mode);
        } else {
          await expectEventually(() => readProp(prop, mode)).not.toBe(
            nativeBefore,
            mode
          );
        }
        nativeAnimated = await readProp(prop, mode);
      }

      await waitForSync([{ id: BOX_REF, ...expectedReactValue(testCase) }]);
      await waitForFrames(RERENDER_FRAMES);

      const reactStyleSynced = JSON.stringify(reactStyles[BOX_REF]);
      if (prop) {
        expect(await readProp(prop, mode)).toBe(nativeAnimated, mode);
      }
      let mountedSynced: number | string | undefined;
      if (mountedProp) {
        const mountedMode = MOUNTED_MODES[mountedProp];
        if (target !== undefined) {
          await expectEventually(() => readMounted(mountedProp)).toBe(
            target,
            mountedMode
          );
        } else {
          await expectEventually(() => readMounted(mountedProp)).not.toBe(
            mountedBefore,
            mountedMode
          );
        }
        mountedSynced = await readMounted(mountedProp);
      }
      if (rotationSin !== undefined) {
        await expectRotationSin(rotationSin);
      }

      const renderCountBefore = boxRenderCount;
      await render(<Scenario counter={1} getStyle={getStyle} image={image} />);
      await waitForFrames(RERENDER_FRAMES);

      expect(boxRenderCount).not.toBe(renderCountBefore);
      expect(JSON.stringify(reactStyles[BOX_REF])).toBe(
        reactStyleSynced,
        ComparisonMode.STRING
      );
      expect(leakingRegistries()).toBe(NO_LEAKS);
      if (prop) {
        expect(await readProp(prop, mode)).toBe(nativeAnimated, mode);
      }
      if (mountedProp) {
        expect(await readMounted(mountedProp)).toBe(
          mountedSynced,
          MOUNTED_MODES[mountedProp]
        );
      }
      if (rotationSin !== undefined) {
        await expectRotationSin(rotationSin, false);
      }
    }
  );

  test('a React render after one sync of several views keeps every settled value', async () => {
    await render(<SeveralBoxes counter={0} />);
    toggle();

    for (const { id, color } of SEVERAL_BOXES) {
      await expectEventually(() =>
        readProp('backgroundColor', ComparisonMode.COLOR, id)
      ).toBe(color, ComparisonMode.COLOR);
    }
    const [first, ...others] = SEVERAL_BOXES;
    await waitForSync([
      {
        id: first.id,
        key: 'backgroundColor',
        json: normalizedJSON('backgroundColor', first.color),
      },
    ]);
    // One sync sets the React state of every settled view.
    for (const { id, color } of others) {
      expect(reactValueOf(id, 'backgroundColor')).toBe(
        normalizedJSON('backgroundColor', color),
        ComparisonMode.STRING
      );
    }
    for (const { id, color } of SEVERAL_BOXES) {
      await expectEventually(() => readMounted('backgroundColor', id)).toBe(
        color,
        ComparisonMode.COLOR
      );
    }

    const renderCountBefore = boxRenderCount;
    await render(<SeveralBoxes counter={1} />);
    await waitForFrames(RERENDER_FRAMES);

    expect(boxRenderCount).toBe(
      renderCountBefore + SEVERAL_BOXES.length,
      ComparisonMode.NUMBER
    );
    expect(leakingRegistries()).toBe(NO_LEAKS);

    for (const { id, color } of SEVERAL_BOXES) {
      expect(reactValueOf(id, 'backgroundColor')).toBe(
        normalizedJSON('backgroundColor', color),
        ComparisonMode.STRING
      );
      expect(await readProp('backgroundColor', ComparisonMode.COLOR, id)).toBe(
        color,
        ComparisonMode.COLOR
      );
      expect(await readMounted('backgroundColor', id)).toBe(
        color,
        ComparisonMode.COLOR
      );
    }
  });
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  box: {
    width: WIDTH_OFF,
    height: 50,
    backgroundColor: 'black',
  },
});
