/*
 * The edge antialiasing of the native box and of its frame-driven twin during an exit with a `transform` track,
 * from the samples. The pixels on screen are not tested.
 */

import type { ViewStyle } from 'react-native';
import { View } from 'react-native';
import { Easing, withSequence, withTiming } from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import type { TraceEvent } from './nativeLayoutTestKit';
import {
  appleSample,
  Box,
  BOX_REF,
  FRAME_BOX_REF,
  HAS_EDGE_ANTIALIASING,
  hasNativeLayoutRoute,
  mountScene,
  styles,
  takeTraceOf,
  transformItemOf,
} from './nativeLayoutTestKit';

type StyleTransform = ViewStyle['transform'];

const START_LEFT = 60;

const pairTags = () =>
  [BOX_REF, FRAME_BOX_REF].map((ref) => getTestComponent(ref).getTag());

const FLAG_DURATION = 900;
const FLAG_READ_MS = 300;

type ExitOperation = [
  kind: string,
  from: number | string,
  ...phaseEnds: (number | string)[],
];
type Exit = {
  operations: ExitOperation[];
  /** The time of all the phases of an operation. */
  durationMs: number;
};

/** A callback on each operation keeps the exit frame-driven. */
const exitOf =
  ({ operations, durationMs }: Exit, isFrameDriven: boolean) =>
  () => {
    'worklet';
    const timingOf = <TValue extends number | string>(
      toValue: TValue,
      duration: number
    ) =>
      withTiming(
        toValue,
        { duration, easing: Easing.linear },
        isFrameDriven
          ? () => {
              'worklet';
            }
          : undefined
      );
    return {
      initialValues: {
        transform: operations.map(([kind, from]) =>
          transformItemOf(kind, from)
        ),
      },
      animations: {
        transform: operations.map(([kind, , ...phaseEnds]) =>
          transformItemOf(
            kind,
            withSequence(
              ...phaseEnds.map((phaseEnd) =>
                timingOf(phaseEnd, durationMs / phaseEnds.length)
              )
            )
          )
        ),
      },
    };
  };

type ExitPairProps = {
  exit: Exit;
  isMounted: boolean;
  transform?: StyleTransform;
};

function ExitPair({ exit, isMounted, transform }: ExitPairProps) {
  return (
    <View style={styles.container}>
      {isMounted && (
        <Box
          left={START_LEFT}
          transform={transform}
          exiting={exitOf(exit, false)}
        />
      )}
      {isMounted && (
        <Box
          left={START_LEFT}
          transform={transform}
          exiting={exitOf(exit, true)}
          refName={FRAME_BOX_REF}
        />
      )}
    </View>
  );
}

/** The edge antialiasing of the native box and of its frame-driven twin. */
async function edgeAntialiasingAt(
  tags: number[],
  elapsedMs: number,
  startMs: number
) {
  await wait(Math.max(0, startMs + elapsedMs - performance.now()));
  const samples = await Promise.all(
    tags.map((tag) => appleSample(tag, 'Transform'))
  );
  return samples.map(({ edgeAntialiasing }) => edgeAntialiasing).join();
}

const hasTransformTrack = (events: TraceEvent[]) =>
  events.some(
    ({ event, target }) => event === 'TrackStarted' && target === 'Transform'
  );

describe('native layout transform and the edge antialiasing of the view', () => {
  if (!hasNativeLayoutRoute || !HAS_EDGE_ANTIALIASING) {
    return;
  }

  test('an exit with a perspective: the view and its frame-driven twin have edge antialiasing during the track', async () => {
    const exit: Exit = {
      operations: [
        ['perspective', 500, 500],
        ['rotateX', '0deg', '60deg'],
      ],
      durationMs: FLAG_DURATION,
    };
    const tag = await mountScene(<ExitPair exit={exit} isMounted />);
    const tags = pairTags();
    const start = performance.now();
    await render(<ExitPair exit={exit} isMounted={false} />);
    expect(await edgeAntialiasingAt(tags, FLAG_READ_MS, start)).toBe(
      'true,true'
    );
    expect(hasTransformTrack(await takeTraceOf(tag))).toBe(true);
    await wait(FLAG_DURATION);
    await render(null);
  });

  test('an exit with a translation of a view that its style rotates: the view and its frame-driven twin have edge antialiasing before the exit and none during the track', async () => {
    const exit: Exit = {
      operations: [['translateX', 0, 81]],
      durationMs: FLAG_DURATION,
    };
    const transform: StyleTransform = [{ rotate: '30deg' }];
    const tag = await mountScene(
      <ExitPair exit={exit} isMounted transform={transform} />
    );
    const tags = pairTags();
    expect(await edgeAntialiasingAt(tags, 0, performance.now())).toBe(
      'true,true'
    );
    const start = performance.now();
    await render(
      <ExitPair exit={exit} isMounted={false} transform={transform} />
    );
    for (const part of [0.25, 0.75]) {
      expect(await edgeAntialiasingAt(tags, part * FLAG_DURATION, start)).toBe(
        'false,false'
      );
    }
    expect(hasTransformTrack(await takeTraceOf(tag))).toBe(true);
    await wait(FLAG_DURATION);
    await render(null);
  });
});
