import React, { useState } from 'react';
import { FlatList, Platform, StyleSheet, View } from 'react-native';
import type { CSSTransitionProperties } from 'react-native-reanimated';
import Animated from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  useTestRef,
  wait,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import {
  isSecondSurfaceAvailable,
  startSecondSurface,
  stopSecondSurface,
} from '../../../ReJest/secondSurface';
import {
  hasNativeCSSTransitions,
  isOfCommand,
} from '../nativeAnimationObservation';
import {
  commandsWithInvalidResults,
  growthOf,
  hasView,
  settledRead,
  summarizeOf,
  takeTraceUntilCommandsEnd,
} from './nativeLayoutLifecycleKit';
import type { TraceEvent } from './nativeLayoutTestKit';
import {
  callbacks,
  DURATION,
  END_LEFT,
  entryExitOf,
  frameDrivenOf,
  hasNativeLayoutRoute,
  layoutOf,
  movingGeometryTest,
  sample,
  START_LEFT,
  summarize,
  takeTrace,
  takeTraceUntilSurfaceClosed,
} from './nativeLayoutTestKit';

const TRACK_MS = 1600;
const BOX = 30;
const SURFACE_TAIL_MS = TRACK_MS + 500;

/**
 * Base behavior (owner item): on Apple the views of retained exits that are
 * children of the surface root stay mounted after the stop of the surface.
 */
const KEEPS_ROOT_EXIT_VIEWS_AT_SURFACE_STOP = Platform.OS === 'ios';

describe('native layout lifecycle: surface teardown', () => {
  if (!hasNativeLayoutRoute || !isSecondSurfaceAvailable()) {
    return;
  }

  movingGeometryTest(
    `the stop of a surface with native commands, frame writers, retained exits, and a start at the stop ends each command one time and keeps no state${KEEPS_ROOT_EXIT_VIEWS_AT_SURFACE_STOP ? ' but the views of the retained exits at the root' : ''}`,
    async () => {
      const caseName = 'combined surface teardown';
      const before = await settledRead(caseName, 'before');
      const surfaceId = await startSecondSurface(TeardownScene);
      let tags: Record<string, number>;
      let started: TraceEvent[];
      try {
        await wait(300);
        tags = Object.fromEntries(
          TEARDOWN_REFS.map((refName) => [
            refName,
            getTestComponent(refName).getTag(),
          ])
        );
        await takeTrace();
        callbacks.length = 0;

        setTeardown({
          ...TEARDOWN_START,
          left: END_LEFT,
          isExitMounted: false,
          opacity: CSS_END_OPACITY,
        });
        await wait(DURATION);
        started = await takeTrace();
        expect(
          (await sample(tags[TEARDOWN_NATIVE_REF], 'PositionX')).playbacks
            .length > 0
        ).toBe(true);
        expect(
          (await sample(tags[TEARDOWN_EXIT_REF], 'Opacity')).playbacks.length >
            0
        ).toBe(true);
        expect(
          (await sample(tags[TEARDOWN_CSS_REF], 'Opacity')).playbacks.length > 0
        ).toBe(hasNativeCSSTransitions);

        setTeardown({
          ...TEARDOWN_START,
          left: END_LEFT,
          isExitMounted: false,
          queuedLeft: END_LEFT,
          opacity: 1,
        });
      } finally {
        await stopSecondSurface(surfaceId);
      }
      const closing = await takeTraceUntilSurfaceClosed(surfaceId);
      await wait(SURFACE_TAIL_MS);
      const late = await takeTrace();
      const events = [...started, ...closing, ...late].filter(
        (event) => event.surfaceId === surfaceId
      );
      const mountedAfterClose = await mountedRefsOf(tags);
      await wait(SURFACE_TAIL_MS);
      console.log(
        `LIFECYCLE-TEARDOWN | ${JSON.stringify({
          queuedStart: queuedStartPathOf(events, tags[TEARDOWN_QUEUED_REF]),
          tags,
          mountedAfterClose,
          mountedLater: await mountedRefsOf(tags),
          callbacks,
          trace: Object.fromEntries(
            TEARDOWN_REFS.map((refName) => [
              refName,
              summarizeOf(events, tags[refName]),
            ])
          ),
        })}`
      );

      expect(
        summarize(events.filter(({ event }) => event === 'SurfaceClosed'))
      ).toBe('SurfaceClosed');
      expect(commandsWithInvalidResults(events)).toBe('');
      expect(workAfterClose(events)).toBe('');
      expect(endsOfClosedCommands(events)).toBe('');
      expect(mountedAfterClose).toBe(
        KEEPS_ROOT_EXIT_VIEWS_AT_SURFACE_STOP
          ? [TEARDOWN_EXIT_REF, TEARDOWN_FRAME_EXIT_REF].join()
          : ''
      );
      expect(callbackCountsOf(TEARDOWN_CALLBACKS)).toBe('');
      expect(callbacks.includes('teardownNative:false')).toBe(true);
      expect(callbacks.includes('teardownFrame:false')).toBe(true);
      expect(callbacks.includes('teardownExit:false')).toBe(true);
      expect(callbacks.includes('teardownFrameExit:false')).toBe(true);
      expect(growthOf(before, await settledRead(caseName, 'after'))).toBe('');
    }
  );
});

describe('native layout lifecycle: list', () => {
  if (!hasNativeLayoutRoute || Platform.OS !== 'android') {
    return;
  }

  movingGeometryTest(
    'a list with rapid inserts, removals, and scrolls during native tracks ends each command one time, keeps its targets, and keeps no state',
    async () => {
      const caseName = 'list';
      const before = await settledRead(caseName, 'before');
      await takeTrace();
      await render(<ListScene />);
      const events = await takeTraceUntilCommandsEnd([]);
      for (let round = 0; round < LIST_ROUNDS; round++) {
        const item = LIST_SIZE + round;
        setListItems((items) => [
          item,
          ...items.filter((_, index) => index !== 2),
        ]);
        await waitForFrames(LIST_ROUND_FRAMES);
        if (round % 2 === 1) {
          listRef.current?.scrollToOffset({
            offset: (round * LIST_SCROLL_STEP) % LIST_SCROLL_RANGE,
            animated: false,
          });
        }
        events.push(...(await takeTrace()));
      }
      const ended = await takeTraceUntilCommandsEnd(events);
      console.log(`LIFECYCLE-LIST | ${JSON.stringify(eventCountsOf(ended))}`);

      expect(ended.some(({ event }) => event === 'Admitted')).toBe(true);
      expect(commandsWithInvalidResults(ended)).toBe('');
      expect(unexpectedUnavailableTargetsOf(ended)).toBe('');
      expect(growthOf(before, await settledRead(caseName, 'after'))).toBe('');
    }
  );
});

const CSS_END_OPACITY = 0.2;

const CSS_TRANSITION: CSSTransitionProperties = {
  transitionProperty: 'opacity',
  transitionDuration: TRACK_MS,
  transitionTimingFunction: 'linear',
};

type LifecycleBoxProps = Pick<
  React.ComponentProps<typeof Animated.View>,
  'layout' | 'entering' | 'exiting'
> & {
  refName: string;
  left?: number;
  opacity?: number;
  transition?: CSSTransitionProperties;
};

function LifecycleBox({
  refName,
  left = START_LEFT,
  opacity = 1,
  transition,
  ...animations
}: LifecycleBoxProps) {
  return (
    <Animated.View
      ref={useTestRef(refName)}
      {...animations}
      style={[lifecycleStyles.box, { marginLeft: left, opacity }, transition]}
    />
  );
}

const TEARDOWN_NATIVE_REF = 'NativeLayoutLifecycleTeardownNative';
const TEARDOWN_FRAME_REF = 'NativeLayoutLifecycleTeardownFrame';
const TEARDOWN_EXIT_REF = 'NativeLayoutLifecycleTeardownExit';
const TEARDOWN_FRAME_EXIT_REF = 'NativeLayoutLifecycleTeardownFrameExit';
const TEARDOWN_CSS_REF = 'NativeLayoutLifecycleTeardownCSS';
const TEARDOWN_QUEUED_REF = 'NativeLayoutLifecycleTeardownQueued';
const TEARDOWN_REFS = [
  TEARDOWN_QUEUED_REF,
  TEARDOWN_NATIVE_REF,
  TEARDOWN_FRAME_REF,
  TEARDOWN_EXIT_REF,
  TEARDOWN_FRAME_EXIT_REF,
  TEARDOWN_CSS_REF,
];
const TEARDOWN_CALLBACKS = [
  'teardownNative',
  'teardownFrame',
  'teardownExit',
  'teardownFrameExit',
  'teardownQueued',
];

const teardownMoveOf = (name: string) =>
  layoutOf({ originX: { duration: TRACK_MS } }, { name });
const teardownExitOf = (name: string) =>
  entryExitOf({ opacity: { initial: 1, to: 0, duration: TRACK_MS } }, { name });
const TEARDOWN_NATIVE_MOVE = teardownMoveOf('teardownNative');
const TEARDOWN_FRAME_MOVE = frameDrivenOf(teardownMoveOf('teardownFrame'));
const TEARDOWN_EXIT = teardownExitOf('teardownExit');
const TEARDOWN_FRAME_EXIT = frameDrivenOf(teardownExitOf('teardownFrameExit'));
const TEARDOWN_QUEUED_MOVE = teardownMoveOf('teardownQueued');

type TeardownState = {
  left: number;
  queuedLeft: number;
  isExitMounted: boolean;
  opacity: number;
};
const TEARDOWN_START: TeardownState = {
  left: START_LEFT,
  queuedLeft: START_LEFT,
  isExitMounted: true,
  opacity: 1,
};
let setTeardown: (state: TeardownState) => void = () => {};

/**
 * Each box with a named callback gets one start, so each callback name is one
 * command. The commit at the stop starts the queued box and a CSS run.
 */
function TeardownScene() {
  const [{ left, queuedLeft, isExitMounted, opacity }, setState] =
    useState<TeardownState>(TEARDOWN_START);
  setTeardown = setState;
  return (
    <View>
      <LifecycleBox
        refName={TEARDOWN_NATIVE_REF}
        left={left}
        layout={TEARDOWN_NATIVE_MOVE}
      />
      <LifecycleBox
        refName={TEARDOWN_FRAME_REF}
        left={left}
        layout={TEARDOWN_FRAME_MOVE}
      />
      {isExitMounted && (
        <LifecycleBox refName={TEARDOWN_EXIT_REF} exiting={TEARDOWN_EXIT} />
      )}
      {isExitMounted && (
        <LifecycleBox
          refName={TEARDOWN_FRAME_EXIT_REF}
          exiting={TEARDOWN_FRAME_EXIT}
        />
      )}
      <LifecycleBox
        refName={TEARDOWN_CSS_REF}
        opacity={opacity}
        transition={CSS_TRANSITION}
      />
      <LifecycleBox
        refName={TEARDOWN_QUEUED_REF}
        left={queuedLeft}
        layout={TEARDOWN_QUEUED_MOVE}
      />
    </View>
  );
}

/**
 * Where the start of the commit at the stop came: the scheduling of the commit
 * against the stop decides it.
 */
function queuedStartPathOf(events: TraceEvent[], tag: number) {
  const closeIndex = events.findIndex(({ event }) => event === 'SurfaceClosed');
  const startIndex = events.findIndex(
    (event) => event.tag === tag && event.event === 'LayoutStartPending'
  );
  if (startIndex < 0) {
    return 'no start';
  }
  return startIndex < closeIndex
    ? 'start before the close'
    : 'start after the close';
}

/**
 * The events of the surface after its `SurfaceClosed` that are not the end of a
 * command or of a track: a start, a mount, or a frame update. A queued CSS
 * start can reach the host after the surface closes.
 */
function workAfterClose(events: TraceEvent[]) {
  const closeIndex = events.findIndex(({ event }) => event === 'SurfaceClosed');
  if (closeIndex < 0) {
    return 'no SurfaceClosed';
  }
  const afterClose = events.slice(closeIndex + 1);
  const receivedBeforeClose = events
    .slice(0, closeIndex)
    .filter(({ event }) => event === 'Received');
  const unendedReceipts: TraceEvent[] = [];
  for (const event of afterClose) {
    if (event.event === 'Received') {
      unendedReceipts.push(event);
    } else if (
      event.event === 'Ended' &&
      event.outcome === 'SurfaceDestroyed'
    ) {
      const receipt = unendedReceipts.findIndex((received) =>
        isOfCommand(event, received)
      );
      const isFirstReceipt = !receivedBeforeClose.some((received) =>
        isOfCommand(event, received)
      );
      if (receipt >= 0 && isFirstReceipt) {
        unendedReceipts.splice(receipt, 1);
      }
    }
  }
  return summarize([
    ...afterClose.filter(
      ({ event }) =>
        !['Received', 'TrackEnded', 'Ended', 'ClientEnded'].includes(event)
    ),
    ...unendedReceipts,
  ]);
}

/**
 * The results after the close that are not `SurfaceDestroyed`. A CSS run can
 * also end `Cancelled`: the unmount of its view can stop it before the close
 * (`SURFACE_END_OUTCOMES` of `nativeTransitions.test.tsx`).
 */
function endsOfClosedCommands(events: TraceEvent[]) {
  const closeIndex = events.findIndex(({ event }) => event === 'SurfaceClosed');
  const isSurfaceEnd = ({ owner, outcome }: TraceEvent) =>
    outcome === 'SurfaceDestroyed' ||
    (owner === 'CSSTransition' && outcome === 'Cancelled');
  return events
    .slice(closeIndex + 1)
    .filter((event) => event.event === 'Ended' && !isSurfaceEnd(event))
    .map(
      ({ owner, tag, outcome, reason }) =>
        `${owner} ${tag} ${outcome}:${reason}`
    )
    .join(', ');
}

async function mountedRefsOf(tags: Record<string, number>) {
  const mounted: string[] = [];
  for (const [refName, tag] of Object.entries(tags)) {
    if (await hasView(tag)) {
      mounted.push(refName);
    }
  }
  return mounted.join();
}

/** The names of `names` with more than one callback. */
const callbackCountsOf = (names: string[]) =>
  names
    .map(
      (name) =>
        [
          name,
          callbacks.filter((entry) => entry.startsWith(`${name}:`)),
        ] as const
    )
    .filter(([, entries]) => entries.length > 1)
    .map(([name, entries]) => `${name} ${entries.join()}`)
    .join(', ');

const LIST_SIZE = 40;
const LIST_INITIAL_ROWS = 12;
const LIST_ROUNDS = 12;
const LIST_ROUND_FRAMES = 3;
const LIST_SCROLL_STEP = 170;
const LIST_SCROLL_RANGE = 600;
const LIST_ITEMS = Array.from({ length: LIST_SIZE }, (_, item) => item);
const LIST_MOVE = layoutOf({
  originX: { duration: TRACK_MS },
  originY: { duration: DURATION },
});
const LIST_ENTERING = entryExitOf({
  opacity: { initial: 0, to: 1, duration: DURATION },
});
const LIST_EXITING = entryExitOf({
  opacity: { initial: 1, to: 0, duration: DURATION },
});

const listRef = React.createRef<FlatList<number>>();
let setListItems: React.Dispatch<React.SetStateAction<number[]>> = () => {};

function ListScene() {
  const [items, setItems] = useState(LIST_ITEMS);
  setListItems = setItems;
  return (
    <FlatList
      ref={listRef}
      data={items}
      keyExtractor={String}
      renderItem={({ item }) => <ListRow item={item} />}
      style={lifecycleStyles.list}
      initialNumToRender={LIST_INITIAL_ROWS}
      windowSize={3}
      removeClippedSubviews={false}
    />
  );
}

function ListRow({ item }: { item: number }) {
  return (
    <Animated.View
      layout={LIST_MOVE}
      entering={LIST_ENTERING}
      exiting={LIST_EXITING}
      style={[lifecycleStyles.box, { marginLeft: (item % 3) * 40 }]}
    />
  );
}

/**
 * The `TargetUnavailable` results other than the refused entering starts of the
 * first transaction. The rows of that transaction can mount before the list is
 * in the window.
 */
function unexpectedUnavailableTargetsOf(events: TraceEvent[]) {
  const firstTransaction = Math.min(
    ...events.map(({ transactionNumber }) => transactionNumber ?? Infinity)
  );
  const isFirstRowStart = (event: TraceEvent) =>
    event.event === 'LayoutStartRefused' &&
    event.startRefusal === 'NotInWindow' &&
    event.layoutAnimationType === 'Entering' &&
    event.transactionNumber === firstTransaction;
  return events
    .filter(
      (event) => event.reason === 'TargetUnavailable' && !isFirstRowStart(event)
    )
    .map(
      (event) =>
        `${summarize([event])}:${event.startRefusal}:${event.layoutAnimationType}:${event.transactionNumber}`
    )
    .join(', ');
}

/** The count of each event with its target, result, and refusal reason. */
const eventCountsOf = (events: TraceEvent[]) =>
  events.reduce<Record<string, number>>((counts, event) => {
    const key = summarize([event]);
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});

const lifecycleStyles = StyleSheet.create({
  box: {
    width: BOX,
    height: BOX,
    backgroundColor: 'teal',
  },
  list: {
    height: 300,
  },
});
