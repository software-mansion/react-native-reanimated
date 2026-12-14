import type { ComponentType } from 'react';
import { View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import {
  describe,
  getTestComponent,
  test,
  useTestRef,
} from '../../../ReJest/RuntimeTestsApi';
import {
  isSecondSurfaceAvailable,
  startSecondSurface,
  stopSecondSurface,
} from '../../../ReJest/secondSurface';
import type { DrawnSample, RecordedProperty } from '../viewSampler';
import { drawnPointOf, recordDrawnValues, valueCountOf } from '../viewSampler';
import type { BoxProps, TraceEvent } from './nativeLayoutTestKit';
import {
  Box,
  callbackOf,
  callbacks,
  DURATION,
  FIRST_FRAME_TRAVEL,
  hasNativeLayoutRoute,
  isNear,
  MOUNTS_IN_DISPATCHES,
  movingGeometryTest,
  POSITION_TOLERANCE,
  styles,
  summarize,
  takeTrace,
} from './nativeLayoutTestKit';

export const describePushModel =
  MOUNTS_IN_DISPATCHES && hasNativeLayoutRoute ? describe : describe.skip;

export const secondSurfaceTest = isSecondSurfaceAvailable()
  ? movingGeometryTest
  : test.skip;

export type SecondSurface = { id: number; stop: () => Promise<void> };

/** Each call of `stop` after the first one gives the promise of the first one. */
export async function startSurface(
  Component: ComponentType
): Promise<SecondSurface> {
  const id = await startSecondSurface(Component);
  let stopping: Promise<void> | undefined;
  return { id, stop: () => (stopping ??= stopSecondSurface(id)) };
}

const MARKER_REF = 'NativeLayoutPushModelMarker';

export const linearOf = (name: string) =>
  LinearTransition.duration(DURATION).withCallback(callbackOf(name));

export const PROPERTIES: RecordedProperty[] = ['frame', 'drawnMatrix'];

type Draw = { timeMs: number; marker: number; frame: number; drawn: number };

export type Move = {
  fault: string;
  /** The place of the box in the first draw of the React batch. */
  leftInBatch: number;
  /**
   * Draws from the first one with the React batch to the first one with the
   * final frame of the box.
   */
  drawsToRelease: number;
  drawsAtEndBeforeHalf: number;
  largestStep: number;
  lastLeft: number;
  starts: number;
  buildsWithNoNativeStart: number;
  callbacks: string[];
  route: string;
};

export async function recordMove(
  tag: number,
  from: number,
  to: number,
  play: () => Promise<void>
): Promise<Move> {
  await takeTrace();
  callbacks.length = 0;
  const samples = await recordDrawnValues(
    [getTestComponent(MARKER_REF).getTag(), tag],
    PROPERTIES,
    play
  );
  const events = eventsOf(await takeTrace(), tag);
  const draws = samples.map(drawOf);
  const batch = draws.findIndex(({ marker }) =>
    isNear(marker, to, POSITION_TOLERANCE)
  );
  const release = draws.findIndex(({ frame }) =>
    isNear(frame, to, POSITION_TOLERANCE)
  );
  const releasedAt = draws[release]?.timeMs ?? NaN;
  return {
    fault: freshStartFaultOf(draws[release], from, to),
    leftInBatch: draws[batch]?.drawn ?? NaN,
    drawsToRelease: batch < 0 ? NaN : release - batch,
    drawsAtEndBeforeHalf: draws.filter(
      ({ timeMs, drawn }) =>
        timeMs >= releasedAt &&
        timeMs < releasedAt + DURATION / 2 &&
        isNear(drawn, to, POSITION_TOLERANCE)
    ).length,
    largestStep: Math.max(
      0,
      ...draws
        .slice(1)
        .map(({ drawn }, index) => Math.abs(drawn - draws[index].drawn))
    ),
    lastLeft: Math.round(draws[draws.length - 1]?.drawn ?? NaN),
    ...routeSummaryOf(events),
    callbacks: [...callbacks],
  };
}

function drawOf({ timeMs, values }: DrawnSample): Draw {
  const frameCount = valueCountOf('frame');
  const viewCount = frameCount + valueCountOf('drawnMatrix');
  const box = values.slice(viewCount);
  return { timeMs, marker: values[0], frame: box[0], drawn: leftOf(box) };
}

export function leftOf(geometry: number[]) {
  const frameCount = valueCountOf('frame');
  return drawnPointOf(
    geometry.slice(0, frameCount),
    geometry.slice(frameCount),
    [0, 0]
  )[0];
}

function freshStartFaultOf(
  release: Draw | undefined,
  from: number,
  to: number
) {
  if (!release) {
    return `no draw has the final frame at ${to}`;
  }
  return Math.abs(release.drawn - from) <= FIRST_FRAME_TRAVEL
    ? ''
    : `the first draw of the final frame shows ${release.drawn}, not ${from}`;
}

export const faultsOf = (moves: Move[]) =>
  moves
    .map(({ fault }, index) => fault && `${index}: ${fault}`)
    .filter(Boolean)
    .join('; ');

export const eventsOf = (events: TraceEvent[], tag: number) =>
  events.filter((event) => event.tag === tag);

export const countOf = (events: TraceEvent[], name: string) =>
  events.filter(({ event }) => event === name).length;

export const routeSummaryOf = (events: TraceEvent[]) => ({
  starts: countOf(events, 'LayoutStartPending'),
  buildsWithNoNativeStart:
    countOf(events, 'LayoutStartRefused') +
    countOf(events, 'LayoutBuildFailed'),
  route:
    summarize(events) +
    events
      .filter(({ startRefusal }) => startRefusal)
      .map(({ startRefusal }) => ` [${startRefusal}]`)
      .join(''),
});

export function report(caseName: string, moves: Move[]) {
  for (const [index, move] of moves.entries()) {
    console.log(`PUSH-MODEL | ${JSON.stringify({ caseName, index, ...move })}`);
  }
}

export const BLOCK_MS = 150;

/**
 * The mount items of this frame ran before the block, and the pull of the frame
 * comes after it. The JS thread commits in the block.
 */
export function blockOneFrame(commit: () => void, afterCommit?: () => void) {
  'worklet';
  requestAnimationFrame(() => {
    scheduleOnRN(commit);
    const end = performance.now() + BLOCK_MS;
    let now = performance.now();
    while (now < end) {
      now = performance.now();
    }
    afterCommit?.();
  });
}

export function MarkedScene({
  isMounted = true,
  ...box
}: BoxProps & { isMounted?: boolean }) {
  return (
    <View collapsable={false} style={styles.container}>
      <Marker left={box.left} />
      {isMounted && <Box {...box} />}
    </View>
  );
}

function Marker({ left }: { left: number }) {
  const ref = useTestRef(MARKER_REF);
  return (
    <Animated.View
      ref={ref}
      style={{
        width: 10,
        height: 10,
        marginLeft: left,
        backgroundColor: 'orange',
      }}
    />
  );
}
