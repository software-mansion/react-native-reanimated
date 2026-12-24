/*
 * The edge antialiasing of a view with a `transform` track, from the samples: during an exit, with a
 * frame-driven twin, and after a layout animation. The pixels on screen are not tested.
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
import type { Operation, TraceEvent } from './nativeLayoutTestKit';
import {
  appleSample,
  Box,
  BOX_REF,
  END_LEFT,
  endTransformOf,
  FRAME_BOX_REF,
  HAS_EDGE_ANTIALIASING,
  hasNativeLayoutRoute,
  layoutOf,
  layoutRefusalOf,
  mountScene,
  Scene,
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
  /** An opacity track of this time keeps the exit after its operations end. */
  fadeMs?: number;
};

/** A callback on each operation keeps the exit frame-driven. */
const exitOf =
  ({ operations, durationMs, fadeMs }: Exit, isFrameDriven: boolean) =>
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
        ...(fadeMs !== undefined && { opacity: 1 }),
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
        ...(fadeMs !== undefined && { opacity: timingOf(0, fadeMs) }),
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

const EDGE_EXITS: [name: string, operations: ExitOperation[]][] = [
  [
    'a perspective',
    [
      ['perspective', 500, 500],
      ['rotateX', '0deg', '60deg'],
    ],
  ],
  ['a rotateZ', [['rotateZ', '0deg', '60deg']]],
  [
    'a rotateX and a rotateY at one time',
    [
      ['rotateX', '0deg', '60deg'],
      ['rotateY', '0deg', '60deg'],
    ],
  ],
];

const HALF_EDGE_EXITS: [name: string, operations: ExitOperation[]][] = [
  ['a rotateZ', [['rotateZ', '0deg', '0deg', '60deg']]],
  [
    'a rotateX and a rotateY together',
    [
      ['rotateX', '0deg', '60deg', '60deg'],
      ['rotateY', '0deg', '0deg', '60deg'],
    ],
  ],
];

async function startExit(exit: Exit) {
  const tag = await mountScene(<ExitPair exit={exit} isMounted />);
  const tags = pairTags();
  const start = performance.now();
  await render(<ExitPair exit={exit} isMounted={false} />);
  return {
    tag,
    edgesAt: (elapsedMs: number) => edgeAntialiasingAt(tags, elapsedMs, start),
  };
}

describe('native layout transform and the edge antialiasing of the view', () => {
  if (!hasNativeLayoutRoute || !HAS_EDGE_ANTIALIASING) {
    return;
  }

  for (const [name, operations] of EDGE_EXITS) {
    test(`an exit with ${name}: the view and its frame-driven twin have edge antialiasing during the track`, async () => {
      const { tag, edgesAt } = await startExit({
        operations,
        durationMs: FLAG_DURATION,
      });
      expect(await edgesAt(FLAG_READ_MS)).toBe('true,true');
      expect(hasTransformTrack(await takeTraceOf(tag))).toBe(true);
      await wait(FLAG_DURATION);
      await render(null);
    });
  }

  for (const [name, operations] of HALF_EDGE_EXITS) {
    test(`an exit with ${name} in only its second half stays frame-driven, and the view and its twin have edge antialiasing in only that half`, async () => {
      const { tag, edgesAt } = await startExit({
        operations,
        durationMs: 2 * FLAG_DURATION,
      });
      expect(await edgesAt(0.5 * FLAG_DURATION)).toBe('false,false');
      expect(await edgesAt(1.5 * FLAG_DURATION)).toBe('true,true');
      const events = await takeTraceOf(tag);
      expect(layoutRefusalOf(events).buildFailureCause).toBe(
        'EdgeAntialiasing'
      );
      expect(hasTransformTrack(events)).toBe(false);
      await wait(FLAG_DURATION);
      await render(null);
    });
  }

  test('an exit that holds the end of a rotateZ at 0 during its fade: the view and its frame-driven twin have edge antialiasing during the rotation and none during the hold', async () => {
    const { tag, edgesAt } = await startExit({
      operations: [['rotateZ', '60deg', '0deg']],
      durationMs: FLAG_DURATION,
      fadeMs: 2 * FLAG_DURATION,
    });
    expect(await edgesAt(FLAG_READ_MS)).toBe('true,true');
    expect(await edgesAt(1.5 * FLAG_DURATION)).toBe('false,false');
    expect(hasTransformTrack(await takeTraceOf(tag))).toBe(true);
    await wait(FLAG_DURATION);
    await render(null);
  });

  test('a layout animation that rotates a view to 0 releases the edge antialiasing at the end of its track', async () => {
    const operations: Operation[] = [['rotate', 1, 0]];
    const box = {
      transform: endTransformOf(operations),
      layout: layoutOf(
        {},
        { transform: { operations, shared: { duration: FLAG_DURATION } } }
      ),
    };
    const tag = await mountScene(<Scene left={START_LEFT} {...box} />);
    await render(<Scene left={END_LEFT} {...box} />);
    await wait(FLAG_READ_MS);
    const playing = await appleSample(tag, 'Transform');
    expect(playing.playbacks.length).toBe(1);
    expect(playing.edgeAntialiasing).toBe(true);
    await wait(FLAG_DURATION);
    const ended = await appleSample(tag, 'Transform');
    expect(ended.playbacks.length).toBe(0);
    expect(ended.edgeAntialiasing).toBe(false);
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
