import { Platform, StyleSheet, View } from 'react-native';
import Animated, {
  getStaticFeatureFlag,
  LinearTransition,
} from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
} from '../../../ReJest/RuntimeTestsApi';

type TraceEvent = {
  event: string;
  tag: number;
  owner: string;
  monotonicTimeMs: number;
  target?: string;
  endpointPolicy?: string;
  finished?: boolean;
  outcome?: string;
  reason?: string;
  transactionNumber?: number;
  presentationValue?: number[];
};

type TargetSample = {
  model: number[];
  presentation: number[];
  monotonicTimeMs: number;
};

type NativeAnimationDevTools = {
  takeNativeAnimationTrace?: (callback: (events: TraceEvent[]) => void) => void;
  armNativeLayoutStart?: (
    tag: number,
    durationMs: number,
    delayMs: number,
    animatesOpacity: boolean,
    count: number
  ) => void;
  sampleNativeAnimationTarget?: (
    tag: number,
    target: string,
    callback: (sample: TargetSample | undefined) => void
  ) => void;
};

const devTools = (
  globalThis as unknown as { __reanimatedModuleProxy: NativeAnimationDevTools }
).__reanimatedModuleProxy;

// The entries exist only in development builds of the native code, and the route only with the flag.
const hasNativeLayoutStarts =
  Platform.OS === 'ios' &&
  getStaticFeatureFlag('IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION') &&
  devTools.armNativeLayoutStart !== undefined;

const BOX_REF = 'NativeLayoutStartBox';
const BOX_SIZE = 50;
const START_LEFT = 0;
const END_LEFT = 100;
const DURATION = 400;
const FRAME_DRIVEN_DURATION = 200;
const POSITION_TOLERANCE = 0.5;
// The travel of two display frames at 60 fps.
const FIRST_FRAME_TRAVEL = ((END_LEFT - START_LEFT) / DURATION) * 34;
const SAMPLE_TOLERANCE = FIRST_FRAME_TRAVEL + POSITION_TOLERANCE;

const centerOf = (left: number) => left + BOX_SIZE / 2;

function takeTrace(): Promise<TraceEvent[]> {
  return new Promise((resolve) => {
    devTools.takeNativeAnimationTrace?.(resolve);
  });
}

const isClientReport = ({ event }: TraceEvent) =>
  event === 'ClientAdmitted' || event === 'ClientEnded';

async function takeTraceOf(tag: number) {
  return (await takeTrace()).filter(
    (event) => event.tag === tag && !isClientReport(event)
  );
}

function sample(tag: number, target: string): Promise<TargetSample> {
  return new Promise((resolve, reject) => {
    devTools.sampleNativeAnimationTarget?.(tag, target, (targetSample) =>
      targetSample ? resolve(targetSample) : reject(new Error('no view'))
    );
  });
}

function summarize(events: TraceEvent[]) {
  return events
    .map(({ event, target, finished, outcome, reason }) =>
      [event, target, finished, outcome, reason]
        .filter((part) => part !== undefined)
        .join(':')
    )
    .join(' > ');
}

function Scene({ left }: { left: number }) {
  const ref = useTestRef(BOX_REF);
  return (
    <View style={styles.container}>
      <Animated.View
        ref={ref}
        layout={LinearTransition.duration(FRAME_DRIVEN_DURATION)}
        style={[styles.box, { marginLeft: left }]}
      />
    </View>
  );
}

async function renderAndArm() {
  await render(<Scene left={START_LEFT} />);
  await wait(50);
  const tag = getTestComponent(BOX_REF).getTag();
  devTools.armNativeLayoutStart?.(tag, DURATION, 0, false, 1);
  await takeTrace();
  return tag;
}

describe('native layout starts after the mount of the final state', () => {
  if (!hasNativeLayoutStarts) {
    return;
  }

  test('the final state mounts before admission and the model holds the endpoint', async () => {
    const tag = await renderAndArm();
    await render(<Scene left={END_LEFT} />);
    await wait(DURATION / 2);

    const events = await takeTraceOf(tag);
    expect(summarize(events)).toBe(
      'LayoutStartPending > LayoutStartMounted > Received > TrackStarted:Position > Admitted > FirstFrameSampled:Position'
    );
    expect(events[0].owner).toBe('Layout');
    expect(events[1].transactionNumber).toBe(events[0].transactionNumber);
    expect(events[3].endpointPolicy).toBe('MountedModelMustMatchEndpoint');

    const expectedXAt = (timeMs: number) => {
      const progress = (timeMs - events[0].monotonicTimeMs) / DURATION;
      return centerOf(START_LEFT) + progress * (END_LEFT - START_LEFT);
    };

    const firstFrame = events[5];
    const firstFrameX = firstFrame.presentationValue![0];
    expect(firstFrameX < centerOf(END_LEFT) - SAMPLE_TOLERANCE).toBe(true);
    expect(
      Math.abs(firstFrameX - expectedXAt(firstFrame.monotonicTimeMs)) <
        SAMPLE_TOLERANCE
    ).toBe(true);

    const { model, presentation, monotonicTimeMs } = await sample(
      tag,
      'Position'
    );
    expect(Math.abs(model[0] - centerOf(END_LEFT)) < 0.01).toBe(true);
    expect(
      Math.abs(presentation[0] - expectedXAt(monotonicTimeMs)) <
        SAMPLE_TOLERANCE
    ).toBe(true);

    await wait(DURATION);
    expect(summarize(await takeTraceOf(tag))).toBe(
      'TrackEnded:Position:true > Ended:Finished:None'
    );
    const end = await sample(tag, 'Position');
    expect(Math.abs(end.presentation[0] - centerOf(END_LEFT)) < 0.01).toBe(
      true
    );
    await render(null);
  });
});

const styles = StyleSheet.create({
  container: {
    width: 300,
    height: 100,
  },
  box: {
    width: BOX_SIZE,
    height: BOX_SIZE,
    backgroundColor: 'teal',
  },
});
