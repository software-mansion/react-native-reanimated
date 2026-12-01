import { useCallback } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type { AnimatedRef, ReanimatedEvent } from 'react-native-reanimated';
import Animated, {
  configureReanimatedLogger,
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useComposedEventHandler,
  useSharedValue,
} from 'react-native-reanimated';
import {
  runOnRuntimeAsyncWithId,
  scheduleOnUI,
  UIRuntimeId,
} from 'react-native-worklets';

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectEventually,
  getSharedValue,
  registerValue,
  render,
  test,
  waitForFrames,
  waitUntilSettled,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

// useComposedEventHandler composing scroll, drag and momentum handlers on one
// Animated.FlatList: each event gives one log line from its matching callback,
// and Reanimated logs nothing. Drag events and, on iOS, momentum begin need a
// real touch, so they are passed to the composed worklet directly: the test
// checks they are subscribed, but their native delivery stays manual.

const LOG = 'COMPOSED_DIFFERENT_EVENTS_LOG';
const SCROLL_LINE = 'scroll handler: onScroll';
/** Every event the three composed handlers subscribe to, in screen order. */
const EVENT_NAMES = [
  'onScroll',
  'onScrollBeginDrag',
  'onScrollEndDrag',
  'onMomentumScrollBegin',
  'onMomentumScrollEnd',
];
const ITEM_SIZE = 100;
const ITEMS = [...Array(20).keys()];
const SCROLL_STEP = 300;
/** Readiness nudges scroll by 1 px per attempt, far below SCROLL_STEP. */
const READY_ATTEMPTS = 10;
const FRAMES_PER_READY_ATTEMPT = 5;
/** Reads, 16 ms apart, without a new log line before the log is final. */
const STABLE_LOG_READS = 10;
/** Frames for a log raised on the UI runtime to reach onLog on JS. */
const LOG_HOP_FRAMES = 3;

/**
 * Momentum events of one animated scrollTo: iOS emits only the end
 * (`_handleFinishedScrolling` in RCTScrollViewComponentView.mm), Android emits
 * both from `startFlingAnimator` (ReactScrollView.kt). Android needs
 * `sendMomentumEvents`, which VirtualizedList always turns on.
 */
const MOMENTUM_LINES =
  Platform.OS === 'ios'
    ? ['momentum handler: onMomentumScrollEnd']
    : [
        'momentum handler: onMomentumScrollBegin',
        'momentum handler: onMomentumScrollEnd',
      ];

type ComposedWorklet = (event: ReanimatedEvent<object>) => void;

/** Written during render, read by the test. Reset in beforeEach. */
let listRef: AnimatedRef<Animated.FlatList<number>> | null = null;
let composedWorklet: ComposedWorklet | null = null;
let composedEventNames: string[] = [];
/** Reanimated warnings and errors logged during the current test. */
const capturedLogs: string[] = [];

function Scenario() {
  const animatedRef = useAnimatedRef<Animated.FlatList<number>>();
  listRef = animatedRef;

  const log = useSharedValue<string[]>([]);
  registerValue(LOG, log);

  const handlerFunc = useCallback(
    (handlerName: string, eventName: string) => {
      'worklet';
      log.value = [...log.value, `${handlerName} handler: ${eventName}`];
    },
    [log]
  );

  const onScrollHandler = useAnimatedScrollHandler({
    onScroll(e) {
      handlerFunc('scroll', e.eventName);
    },
  });

  const onDragHandler = useAnimatedScrollHandler({
    onBeginDrag(e) {
      handlerFunc('drag', e.eventName);
    },
    onEndDrag(e) {
      handlerFunc('drag', e.eventName);
    },
  });

  const onMomentumHandler = useAnimatedScrollHandler({
    onMomentumBegin(e) {
      handlerFunc('momentum', e.eventName);
    },
    onMomentumEnd(e) {
      handlerFunc('momentum', e.eventName);
    },
  });

  const composedHandler = useComposedEventHandler([
    onScrollHandler,
    onDragHandler,
    onMomentumHandler,
  ]);
  // Reads the internal fields that WorkletEventHandler registers natively.
  ({ worklet: composedWorklet, eventNames: composedEventNames } = (
    composedHandler as unknown as {
      workletEventHandler: { worklet: ComposedWorklet; eventNames: string[] };
    }
  ).workletEventHandler);

  return (
    <View style={styles.container}>
      <Animated.FlatList
        ref={animatedRef}
        onScroll={composedHandler}
        style={styles.list}
        data={ITEMS}
        keyExtractor={(item) => `${item}`}
        renderItem={() => <View style={styles.item} />}
      />
    </View>
  );
}

function sendScroll(offset: number, animated: boolean) {
  const ref = listRef;
  if (!ref) {
    throw new Error('List ref was not set');
  }
  scheduleOnUI(() => {
    'worklet';
    scrollTo(ref, 0, offset, animated);
  });
}

async function readLog() {
  return await getSharedValue<string[]>(LOG);
}

async function waitUntilLogSettles() {
  await waitUntilSettled(async () => (await readLog()).length, {
    stableFrames: STABLE_LOG_READS,
  });
}

/**
 * A scroll command sent before the native list mounts is dropped. Nudges the
 * list until the scroll handler logs an event.
 */
async function renderReadyList() {
  await render(<Scenario />);
  for (let attempt = 1; attempt <= READY_ATTEMPTS; attempt++) {
    const before = (await readLog()).length;
    sendScroll(attempt, false);
    await waitForFrames(FRAMES_PER_READY_ATTEMPT);
    if ((await readLog()).slice(before).includes(SCROLL_LINE)) {
      await waitUntilLogSettles();
      return;
    }
  }
  throw new Error('Scroll handler never received an event');
}

describe('useComposedEventHandler with handlers for different events', () => {
  beforeEach(() => {
    listRef = null;
    composedWorklet = null;
    composedEventNames = [];
    capturedLogs.length = 0;
    configureReanimatedLogger({}, ({ message }) => {
      capturedLogs.push(message);
    });
  });

  afterEach(() => {
    // Back to the default config, without the onLog callback.
    configureReanimatedLogger({});
  });

  test('an animated scroll logs onScroll and the momentum events of the platform', async () => {
    await renderReadyList();
    const start = (await readLog()).length;

    sendScroll(SCROLL_STEP, true);
    await expectEventually(
      async () =>
        (await readLog())
          .slice(start)
          .filter((line) => line === MOMENTUM_LINES[MOMENTUM_LINES.length - 1])
          .length
    ).toBe(1, ComparisonMode.NUMBER);
    await waitUntilLogSettles();

    const lines = (await readLog()).slice(start);
    // The number of onScroll events varies with frames; test 2 checks that
    // each event gives exactly one line.
    const scrollLines = lines.filter((line) => line === SCROLL_LINE);
    expect(scrollLines.length).toBeWithinRange(1, Number.MAX_SAFE_INTEGER);
    expect(lines.filter((line) => line !== SCROLL_LINE)).toBe(
      MOMENTUM_LINES,
      ComparisonMode.ARRAY
    );
    expect(capturedLogs.join('\n')).toBe('');
  });

  test('each event passed to the composed handler gives one line from its callback', async () => {
    await render(<Scenario />);
    const worklet = composedWorklet;
    if (!worklet) {
      throw new Error('Composed handler was not set');
    }
    expect([...composedEventNames].sort()).toBe(
      [...EVENT_NAMES].sort(),
      ComparisonMode.ARRAY
    );
    const start = (await readLog()).length;

    const eventNames = EVENT_NAMES;
    await runOnRuntimeAsyncWithId(UIRuntimeId, () => {
      'worklet';
      for (const eventName of eventNames) {
        worklet({ eventName } as ReanimatedEvent<object>);
      }
    });

    expect((await readLog()).slice(start)).toBe(
      [
        SCROLL_LINE,
        'drag handler: onScrollBeginDrag',
        'drag handler: onScrollEndDrag',
        'momentum handler: onMomentumScrollBegin',
        'momentum handler: onMomentumScrollEnd',
      ],
      ComparisonMode.ARRAY
    );
    // onLog reaches the test through scheduleOnRN (ConfigHelper.native.ts).
    await waitForFrames(LOG_HOP_FRAMES);
    expect(capturedLogs.join('\n')).toBe('');
  });
});

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  list: {
    height: 2 * ITEM_SIZE,
    width: ITEM_SIZE,
  },
  item: {
    backgroundColor: 'lightblue',
    borderBottomWidth: 1,
    height: ITEM_SIZE,
  },
});
