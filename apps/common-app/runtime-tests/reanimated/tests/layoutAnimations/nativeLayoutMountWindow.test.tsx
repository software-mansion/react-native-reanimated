/*
 * The Android mount window of native layout starts: a start of a pull runs in the `didMountItems` of the
 * dispatch that mounts its final state, and the first drawn frame of
 * each start, replacement, hand-over, hide, and natural end. The draw checks read the records of
 * the view sampler (`viewSampler.ts`): each draw of the window, with its uptime, on the clock of the trace and
 * of the animation timestamps. Each case logs its draw records (`logDrawnValues`).
 *
 * Not proved: the pixels on screen (the phone recording of section 5.2 links them to the trace), a value that
 * the window does not draw, 120 Hz.
 */
import { View } from 'react-native';

import {
  describe,
  expect,
  render,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import type { DrawnSample, RecordedProperty } from '../viewSampler';
import {
  drawnPointOf,
  logDrawnValues,
  recordDrawnValues,
  uptimeMs,
  valueCountOf,
} from '../viewSampler';
import type { BoxProps, TraceEvent } from './nativeLayoutTestKit';
import {
  Box,
  DURATION,
  END_LEFT,
  FIRST_FRAME_TRAVEL,
  hasNativeLayoutRoute,
  isHostEvent,
  isNear,
  mountScene,
  MOUNTS_IN_DISPATCHES,
  NATIVE_START,
  POSITION_TOLERANCE,
  START_LEFT,
  styles,
  summarize,
  takeTrace,
  movingGeometryTest,
} from './nativeLayoutTestKit';

const SETTLE_MS = 300;

describe('native layout mount window', () => {
  if (!MOUNTS_IN_DISPATCHES || !hasNativeLayoutRoute) {
    return;
  }

  movingGeometryTest(
    'a start mounts its final state and is admitted in the didMountItems of its dispatch',
    async () => {
      const tag = await mountScene(<PlaceScene left={START_LEFT} />);
      let renderStartMs = 0;
      const samples = await recordDrawnValues(
        tag,
        PLACE_PROPERTIES,
        async () => {
          renderStartMs = await uptimeMs();
          await render(<PlaceScene left={END_LEFT} />);
          await wait(DURATION + SETTLE_MS);
        }
      );
      logDrawnValues('a start in its dispatch', samples, { renderStartMs });
      const events = await takeTrace();
      const ofView = events.filter((event) => event.tag === tag);
      expect(summarize(ofView.filter(isHostEvent).slice(0, 6))).toBe(
        NATIVE_START
      );
      const pending = requireOf(ofView, 'LayoutStartPending');
      expect(requireOf(ofView, 'LayoutStartMounted').transactionNumber).toBe(
        pending.transactionNumber
      );
      const admitted = requireOf(ofView, 'Admitted');
      const reported = events.find(
        (event) =>
          event.event === 'LayoutMountReported' &&
          event.surfaceId === pending.surfaceId &&
          event.transactionNumber === pending.transactionNumber
      );
      expect(
        reported !== undefined && reported.sequence > admitted.sequence
      ).toBe(true);
      expect(
        freshStartFaultsOf(placeDrawsOf(samples, 1), START_LEFT, END_LEFT).join(
          '; '
        )
      ).toBe('');
      await render(null);
    }
  );
});

const PLACE_PROPERTIES: RecordedProperty[] = ['frame', 'drawnMatrix'];

type Place = { frameLeft: number; drawnLeft: number };
type PlaceDraw = { timeMs: number; places: Place[] };

/**
 * The frame left and the drawn left of each view of a draw, in dp from the
 * parent.
 */
function placeDrawsOf(samples: DrawnSample[], viewCount: number) {
  const frameCount = valueCountOf('frame');
  const viewValueCount = frameCount + valueCountOf('drawnMatrix');
  return samples.map(
    ({ timeMs, values }): PlaceDraw => ({
      timeMs,
      places: Array.from({ length: viewCount }, (_, view) => {
        const offset = view * viewValueCount;
        const frame = values.slice(offset, offset + frameCount);
        const matrix = values.slice(
          offset + frameCount,
          offset + viewValueCount
        );
        return {
          frameLeft: frame[0],
          drawnLeft: drawnPointOf(frame, matrix, [0, 0])[0],
        };
      }),
    })
  );
}

/** The first draw of the new layout of a start must show the start value. */
function freshStartFaultsOf(draws: PlaceDraw[], from: number, to: number) {
  const firstNew = draws.find(({ places: [place] }) =>
    isNear(place.frameLeft, to, POSITION_TOLERANCE)
  );
  if (!firstNew) {
    return [`no draw has the new layout at ${to}`];
  }
  const { drawnLeft } = firstNew.places[0];
  return Math.abs(drawnLeft - from) <= FIRST_FRAME_TRAVEL
    ? []
    : [
        `the first draw of the new layout, at ${firstNew.timeMs} ms, shows ${drawnLeft}, not the start value ${from}`,
      ];
}

function requireOf(events: TraceEvent[], name: string) {
  const found = events.find((event) => event.event === name);
  if (!found) {
    throw new Error(`The trace has no ${name} event: ${summarize(events)}.`);
  }
  return found;
}

function PlaceScene(box: BoxProps) {
  return (
    <View collapsable={false} style={styles.container}>
      <Box {...box} />
    </View>
  );
}
