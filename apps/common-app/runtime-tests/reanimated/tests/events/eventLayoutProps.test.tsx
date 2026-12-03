import { Platform, StyleSheet, View } from 'react-native';
import type { AnimatedRef, SharedValue } from 'react-native-reanimated';
import Animated, {
  scrollTo,
  setNativeProps,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';

import {
  describe,
  expect,
  getSharedValue,
  getTestComponent,
  registerValue,
  render,
  test,
  useTestRef,
  waitForFrames,
  waitUntilSettled,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

const BOX_REF = 'EVENT_LAYOUT_BOX';
const OFFSET = 'EVENT_LAYOUT_OFFSET';
const CALL_COUNT = 'EVENT_LAYOUT_CALL_COUNT';
const EVENTS_LEFT = 'EVENT_LAYOUT_EVENTS_LEFT';

const BOX_BASE_HEIGHT = 50;
const LIST_HEIGHT = 300;
const CONTENT_HEIGHT = 2000;
const SCROLL_OFFSET = 120;
const FRAMES_TO_MOUNT = 4;
const READY_ATTEMPTS = 10;
const FRAMES_PER_READY_ATTEMPT = 5;
const FIRST_EVENT_HEIGHT = 140;
const FIRST_EVENT_OPACITY = 0.3;
const SECOND_EVENT_OPACITY = 0.8;

const androidTest = Platform.OS === 'android' ? test : test.skip;

let scrollViewRef: AnimatedRef<Animated.ScrollView> | null = null;
let eventsLeftValue: SharedValue<number> | null = null;

function Scenario() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  scrollViewRef = scrollRef;
  const boxRef = useTestRef(BOX_REF);

  const offset = useSharedValue(0);
  const callCount = useSharedValue(0);
  registerValue(OFFSET, offset);
  registerValue(CALL_COUNT, callCount);

  const onScroll = useAnimatedScrollHandler((event) => {
    offset.value = event.contentOffset.y;
    callCount.value += 1;
  });

  const boxStyle = useAnimatedStyle(() => ({
    height: BOX_BASE_HEIGHT + offset.value,
  }));

  return (
    <View style={styles.container}>
      <Animated.ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={1}
        style={styles.list}>
        <View style={styles.content} />
      </Animated.ScrollView>
      <Animated.View ref={boxRef} style={[styles.box, boxStyle]} />
    </View>
  );
}

function TwoEventsScenario() {
  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  scrollViewRef = scrollRef;
  const boxRef = useAnimatedRef<Animated.View>();
  const boxTestRef = useTestRef(BOX_REF);

  const eventsLeft = useSharedValue(0);
  eventsLeftValue = eventsLeft;
  const callCount = useSharedValue(0);
  registerValue(EVENTS_LEFT, eventsLeft);
  registerValue(CALL_COUNT, callCount);

  const onScroll = useAnimatedScrollHandler(() => {
    callCount.value += 1;
    if (eventsLeft.value === 2) {
      setNativeProps(boxRef, {
        height: FIRST_EVENT_HEIGHT,
        opacity: FIRST_EVENT_OPACITY,
      });
    } else if (eventsLeft.value === 1) {
      setNativeProps(boxRef, { opacity: SECOND_EVENT_OPACITY });
    }
    eventsLeft.value = Math.max(eventsLeft.value - 1, 0);
  });

  return (
    <View style={styles.container}>
      <Animated.ScrollView
        ref={scrollRef}
        onScroll={onScroll}
        scrollEventThrottle={1}
        style={styles.list}>
        <View style={styles.content} />
      </Animated.ScrollView>
      <Animated.View
        ref={(view: Animated.View | null) => {
          boxRef(view);
          boxTestRef.current = view;
        }}
        style={[styles.box, styles.baseHeight]}
      />
    </View>
  );
}

function sendTwoScrollsInOneBatch(firstOffset: number, secondOffset: number) {
  const ref = scrollViewRef;
  const eventsLeft = eventsLeftValue;
  if (!ref || !eventsLeft) {
    throw new Error('Scenario refs were not set');
  }
  scheduleOnUI(() => {
    'worklet';
    eventsLeft.value = 2;
    scrollTo(ref, 0, firstOffset, false);
    scrollTo(ref, 0, secondOffset, false);
  });
}

function sendScroll(offset: number) {
  const ref = scrollViewRef;
  if (!ref) {
    throw new Error('Scroll view ref was not set');
  }
  scheduleOnUI(() => {
    'worklet';
    scrollTo(ref, 0, offset, false);
  });
}

async function waitForScrollHandlerReady() {
  for (let attempt = 1; attempt <= READY_ATTEMPTS; attempt++) {
    const countBefore = await getSharedValue<number>(CALL_COUNT);
    sendScroll(attempt);
    await waitForFrames(FRAMES_PER_READY_ATTEMPT);
    if ((await getSharedValue<number>(CALL_COUNT)) > countBefore) {
      await waitUntilSettled(() => getSharedValue<number>(CALL_COUNT));
      return;
    }
  }
  throw new Error('Scroll handler never received an event');
}

async function getMountedBoxProps() {
  const props = await getTestComponent(BOX_REF).getMountedViewProps();
  if (!props) {
    throw new Error('Box is not mounted');
  }
  return props;
}

describe('Layout props that a scroll event sets', () => {
  test('mount within a few frames after the event', async () => {
    await render(<Scenario />);
    await waitForScrollHandlerReady();

    sendScroll(SCROLL_OFFSET);
    await waitForFrames(FRAMES_TO_MOUNT);

    expect(await getSharedValue<number>(OFFSET)).toBe(
      SCROLL_OFFSET,
      ComparisonMode.PIXEL
    );
    expect((await getMountedBoxProps()).height).toBe(
      BOX_BASE_HEIGHT + SCROLL_OFFSET,
      ComparisonMode.PIXEL
    );
  });
});

describe('Props of one view from two events before one flush', () => {
  androidTest('keep the prop of the later event', async () => {
    await render(<TwoEventsScenario />);
    await waitForScrollHandlerReady();

    sendTwoScrollsInOneBatch(SCROLL_OFFSET, 2 * SCROLL_OFFSET);
    await waitForFrames(FRAMES_TO_MOUNT);

    expect(await getSharedValue<number>(EVENTS_LEFT)).toBe(0);
    const props = await getMountedBoxProps();
    expect(props.height).toBe(FIRST_EVENT_HEIGHT, ComparisonMode.PIXEL);
    expect(props.opacity).toBe(
      SECOND_EVENT_OPACITY,
      ComparisonMode.FLOAT_DISTANCE
    );
  });
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  list: {
    height: LIST_HEIGHT,
    flexGrow: 0,
  },
  content: {
    height: CONTENT_HEIGHT,
    backgroundColor: 'lightblue',
  },
  baseHeight: {
    height: BOX_BASE_HEIGHT,
  },
  box: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 50,
    backgroundColor: 'orange',
  },
});
