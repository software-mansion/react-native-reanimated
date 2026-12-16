import type { ComponentRef, ReactNode } from 'react';
import { forwardRef, useCallback, useEffect } from 'react';
import type { ViewProps, ViewStyle } from 'react-native';
import { findNodeHandle, StyleSheet, View } from 'react-native';
import type { AnimatedStyle } from 'react-native-reanimated';
import Animated, {
  getStaticFeatureFlag,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { runOnUISync, scheduleOnUI } from 'react-native-worklets';

import {
  advanceAnimationTimer,
  afterAll,
  beforeEach,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  mockAnimationTimer,
  render,
  test,
  useTestRef,
  waitForFrames,
} from '../../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../../ReJest/types';

// One useAnimatedStyle shared by views that mount at different times (#2851).
// The easing is not covered.

const ALWAYS_REF = 'SHARED_STYLE_ALWAYS';
const TOGGLED_REF = 'SHARED_STYLE_TOGGLED';
const SCOPED_REF = 'SHARED_STYLE_SCOPED';
const counterRef = (index: number) => `SHARED_STYLE_COUNTER_${index}`;
const storedRef = (index: number) => `SHARED_STYLE_STORED_${index}`;
const COLORS = {
  always: 'orange',
  toggled: 'black',
  counter: 'blue',
  stored: 'green',
};

const INITIAL_WIDTH = 100;
const FIRST_WIDTH = 250;
const SECOND_WIDTH = 180;
const THIRD_WIDTH = 220;
const FOURTH_WIDTH = 140;
const TIMING_CONFIG = { duration: 300 };
// Also the frames a view that stays mounted is watched for after a render.
const RECORDED_FRAMES = 5;

const isSettledPropsSyncEnabled =
  getStaticFeatureFlag('FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS') &&
  !getStaticFeatureFlag('USE_ANIMATION_BACKEND');
// No CI build turns the settled sync off.
const syncBackTest = isSettledPropsSyncEnabled ? test : test.skip;

let applyWidth: ((width: number) => void) | undefined;
let reactWidthOfAlwaysView: number | undefined;
// Each element keeps the style of the render that first needed it.
const storedViews = new Map<number, ReactNode>();

type ScenarioState = {
  toggled: boolean;
  counter: number;
  stored: number;
  // A new config object in each render makes the render restart the mapper.
  configPerRender?: boolean;
};
// `range` is [min, max] of the frames seen since watchWidths, empty before the first one.
type RecordedView = { tag: number; firstWidths: number[]; range?: number[] };
type RecorderGlobal = typeof globalThis & {
  __sharedStyleViews?: Record<string, RecordedView>;
};

type ReportingViewProps = ViewProps & { onStyle?: (style: ViewStyle) => void };

const ReportingView = forwardRef<ComponentRef<typeof View>, ReportingViewProps>(
  ({ onStyle, ...props }, ref) => {
    onStyle?.(StyleSheet.flatten(props.style) ?? {});
    return <View ref={ref} {...props} />;
  }
);

const AnimatedReportingView = Animated.createAnimatedComponent(ReportingView);

function SharedBox({
  name,
  animatedStyle,
  color,
  onStyle,
}: {
  name: string;
  animatedStyle: AnimatedStyle<ViewStyle>;
  color: string;
  onStyle?: (style: ViewStyle) => void;
}) {
  const testRef = useTestRef(name);
  const setRef = useCallback(
    (view: ComponentRef<typeof AnimatedReportingView> | null) => {
      testRef.current = view;
      const tag = findNodeHandle(view);
      if (typeof tag === 'number') {
        startRecording(name, tag);
      } else {
        // The view unmounted. A view that mounts again under this name must
        // not be checked against the frames of the previous mount.
        stopRecording(name);
      }
    },
    [testRef, name]
  );
  return (
    <AnimatedReportingView
      ref={setRef}
      collapsable={false}
      onStyle={onStyle}
      style={[styles.box, { backgroundColor: color }, animatedStyle]}
    />
  );
}

function reportAlwaysViewStyle(style: ViewStyle) {
  reactWidthOfAlwaysView =
    typeof style.width === 'number' ? style.width : undefined;
}

function Scenario({
  toggled,
  counter,
  stored,
  configPerRender,
}: ScenarioState) {
  const width = useSharedValue(INITIAL_WIDTH);

  useEffect(() => {
    applyWidth = (value) => {
      width.value = value;
    };
  }, [width]);

  const config = configPerRender ? { ...TIMING_CONFIG } : TIMING_CONFIG;
  const style = useAnimatedStyle(() => ({
    width: withTiming(width.value, config),
  }));

  // Runs from the first render, so a late view is sampled from the frame its
  // ref reports it, before the test reads anything.
  useFrameCallback(() => {
    const views = (globalThis as RecorderGlobal).__sharedStyleViews;
    if (!views) {
      return;
    }
    for (const name of Object.keys(views)) {
      const view = views[name];
      const props = global._obtainMountedViewProps(view.tag, false);
      if (!props) {
        continue;
      }
      const mountedWidth: number = props.width;
      if (view.firstWidths.length < RECORDED_FRAMES) {
        view.firstWidths.push(mountedWidth);
      }
      if (view.range) {
        view.range = view.range.length
          ? [
              Math.min(view.range[0], mountedWidth),
              Math.max(view.range[1], mountedWidth),
            ]
          : [mountedWidth, mountedWidth];
      }
    }
  });

  for (let index = 0; index < stored; index++) {
    if (!storedViews.has(index)) {
      storedViews.set(
        index,
        <SharedBox
          key={storedRef(index)}
          name={storedRef(index)}
          animatedStyle={style}
          color={COLORS.stored}
        />
      );
    }
  }
  const scopedView = (
    <SharedBox name={SCOPED_REF} animatedStyle={style} color={COLORS.toggled} />
  );

  return (
    <View style={styles.container}>
      <SharedBox
        name={ALWAYS_REF}
        animatedStyle={style}
        color={COLORS.always}
        onStyle={reportAlwaysViewStyle}
      />
      {toggled && (
        <SharedBox
          name={TOGGLED_REF}
          animatedStyle={style}
          color={COLORS.toggled}
        />
      )}
      {toggled && scopedView}
      {Array.from({ length: counter }, (_, index) => (
        <SharedBox
          key={counterRef(index)}
          name={counterRef(index)}
          animatedStyle={style}
          color={COLORS.counter}
        />
      ))}
      {Array.from({ length: stored }, (_, index) => storedViews.get(index))}
    </View>
  );
}

function mountedRefs({ toggled, counter, stored }: ScenarioState) {
  return [
    ALWAYS_REF,
    ...(toggled ? [TOGGLED_REF, SCOPED_REF] : []),
    ...Array.from({ length: counter }, (_, index) => counterRef(index)),
    ...Array.from({ length: stored }, (_, index) => storedRef(index)),
  ];
}

async function readShadowTreeWidth(ref: string) {
  return Number(await getTestComponent(ref).getAnimatedStyle('width'));
}

async function readMountedWidth(ref: string) {
  return (await getTestComponent(ref).getMountedViewProps())?.width;
}

async function expectShadowTreeWidths(state: ScenarioState, width: number) {
  for (const ref of mountedRefs(state)) {
    expect(await readShadowTreeWidth(ref)).toBe(width, ComparisonMode.PIXEL);
  }
}

async function readMountedWidths(refs: string[]) {
  const widths = [];
  for (const ref of refs) {
    widths.push(await readMountedWidth(ref));
  }
  return widths;
}

async function expectAllWidths(state: ScenarioState, width: number) {
  await expectShadowTreeWidths(state, width);
  for (const ref of mountedRefs(state)) {
    expect(await readMountedWidth(ref)).toBe(width, ComparisonMode.PIXEL);
  }
}

function setWidth(width: number) {
  if (!applyWidth) {
    throw new Error('The scenario is not mounted');
  }
  applyWidth(width);
}

function startRecording(name: string, tag: number) {
  scheduleOnUI(() => {
    'worklet';
    const global = globalThis as RecorderGlobal;
    global.__sharedStyleViews ??= {};
    global.__sharedStyleViews[name] = { tag, firstWidths: [] };
  });
}

function stopRecording(name: string) {
  scheduleOnUI(() => {
    'worklet';
    delete (globalThis as RecorderGlobal).__sharedStyleViews?.[name];
  });
}

function readFirstFrames(name: string) {
  return runOnUISync(() => {
    'worklet';
    const views = (globalThis as RecorderGlobal).__sharedStyleViews;
    return [...(views?.[name]?.firstWidths ?? [])];
  });
}

function resetRecorder() {
  runOnUISync(() => {
    'worklet';
    (globalThis as RecorderGlobal).__sharedStyleViews = {};
  });
}

function watchWidths(names: string[]) {
  runOnUISync(() => {
    'worklet';
    const views = (globalThis as RecorderGlobal).__sharedStyleViews;
    for (const name of names) {
      const view = views?.[name];
      if (view) {
        view.range = [];
      }
    }
  });
}

function stopWatchingWidth(name: string) {
  return runOnUISync(() => {
    'worklet';
    const view = (globalThis as RecorderGlobal).__sharedStyleViews?.[name];
    const range = [...(view?.range ?? [])];
    delete view?.range;
    return range;
  });
}

// A revert by a React commit can show for one frame only, so a read after the render would miss it.
function expectWatchedWidths(names: string[], width: number) {
  for (const name of names) {
    expect(stopWatchingWidth(name)).toBe([width, width], ComparisonMode.ARRAY);
  }
}

// While the width animates, a view mounts with `animationTarget` from
// initialUpdaterRun and gets the animated width on the next frame.
async function expectFirstFramesAt(
  refs: string[],
  width: number,
  animationTarget?: number
) {
  const skippedFrames = animationTarget === undefined ? 0 : 1;
  for (const ref of refs) {
    await expectEventually(() => readFirstFrames(ref).length).toBe(
      RECORDED_FRAMES,
      ComparisonMode.NUMBER
    );
    const frames = readFirstFrames(ref);
    if (animationTarget !== undefined) {
      expect(frames[0]).toBeWithinRange(
        Math.min(width, animationTarget) - 0.5,
        Math.max(width, animationTarget) + 0.5
      );
    }
    expect(frames.slice(skippedFrames)).toBe(
      Array.from({ length: RECORDED_FRAMES - skippedFrames }, () => width),
      ComparisonMode.ARRAY
    );
  }
}

async function renderAndExpectWidths(
  state: ScenarioState,
  width: number,
  previous?: ScenarioState,
  animationTarget?: number
) {
  const before = previous ? mountedRefs(previous) : [];
  const after = mountedRefs(state);
  const mountedNow = after.filter((ref) => !before.includes(ref));
  const alreadyMounted = before.filter((ref) => after.includes(ref));
  watchWidths(alreadyMounted);
  await render(<Scenario {...state} />);
  if (animationTarget === undefined) {
    await expectShadowTreeWidths(state, width);
  }
  await expectFirstFramesAt(mountedNow, width, animationTarget);
  if (mountedNow.length === 0) {
    await waitForFrames(RECORDED_FRAMES);
  }
  expectWatchedWidths(alreadyMounted, width);
  await expectAllWidths(state, width);
}

async function animateTo(
  state: ScenarioState,
  width: number,
  onAnimationEnd?: () => void
) {
  setWidth(width);
  const refs = mountedRefs(state);
  await expectEventually(() => readMountedWidths(refs)).toBe(
    refs.map(() => width),
    ComparisonMode.ARRAY
  );
  onAnimationEnd?.();
  await expectAllWidths(state, width);
}

async function expectLateMountsToFollow(syncBack: boolean) {
  const initial = { toggled: false, counter: 0, stored: 0 };
  await renderAndExpectWidths(initial, INITIAL_WIDTH);
  // The sync runs SETTLED_ANIMATION_THRESHOLD_MS (1000 ms) after the last
  // update at the earliest, so React still has the initial width here.
  await animateTo(initial, FIRST_WIDTH, () => {
    if (!syncBack) {
      expect(reactWidthOfAlwaysView).toBe(INITIAL_WIDTH, ComparisonMode.PIXEL);
    }
  });
  if (syncBack) {
    await expectEventually(() => reactWidthOfAlwaysView).toBe(
      FIRST_WIDTH,
      ComparisonMode.PIXEL
    );
  }

  const firstMount = { toggled: true, counter: 1, stored: 1 };
  await renderAndExpectWidths(firstMount, FIRST_WIDTH, initial);
  await animateTo(firstMount, SECOND_WIDTH);

  // Nothing mounts, so ViewDescriptorsSet.add does not re-apply the width and
  // only ReanimatedCommitHook keeps the views that stay.
  const removal = { toggled: false, counter: 1, stored: 1 };
  await renderAndExpectWidths(removal, SECOND_WIDTH, firstMount);

  const secondMount = { toggled: false, counter: 2, stored: 2 };
  await renderAndExpectWidths(secondMount, SECOND_WIDTH, removal);
  await animateTo(secondMount, THIRD_WIDTH);

  const remount = { toggled: true, counter: 2, stored: 2 };
  await renderAndExpectWidths(remount, THIRD_WIDTH, secondMount);
  await animateTo(remount, FOURTH_WIDTH);
}

describe('animated style shared by views that mount at different times', () => {
  beforeEach(() => {
    applyWidth = undefined;
    resetRecorder();
    reactWidthOfAlwaysView = undefined;
    storedViews.clear();
  });

  afterAll(() => {
    runOnUISync(() => {
      'worklet';
      delete (globalThis as RecorderGlobal).__sharedStyleViews;
    });
  });

  test('views that mount before the settled value reaches React get the current width and follow later animations', async () => {
    await expectLateMountsToFollow(false);
  });

  syncBackTest(
    'views that mount after the settled value reaches React get the current width and follow later animations',
    async () => {
      await expectLateMountsToFollow(true);
    }
  );

  test('views that mount while the width animates join the animation', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    const initial = {
      toggled: false,
      counter: 0,
      stored: 0,
      configPerRender: true,
    };
    await renderAndExpectWidths(initial, INITIAL_WIDTH);
    setWidth(FIRST_WIDTH);
    // The mapper starts the animation on the UI thread, before the clock moves. One frame is enough, 3 is slack.
    await waitForFrames(3);
    await advanceAnimationTimer(TIMING_CONFIG.duration / 2);
    const midWidth = Number(await readMountedWidth(ALWAYS_REF));
    expect(midWidth).toBeWithinRange(INITIAL_WIDTH + 1, FIRST_WIDTH - 1);

    const lateMount = { ...initial, toggled: true, counter: 1, stored: 1 };
    await renderAndExpectWidths(lateMount, midWidth, initial, FIRST_WIDTH);

    // An animation restarted by the mount would not be over yet.
    await advanceAnimationTimer(TIMING_CONFIG.duration / 2);
    await expectAllWidths(lateMount, FIRST_WIDTH);
  });
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  box: {
    height: 30,
    width: INITIAL_WIDTH,
    marginVertical: 4,
  },
});
