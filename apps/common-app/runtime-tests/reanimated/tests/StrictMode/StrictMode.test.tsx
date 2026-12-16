import {
  advanceAnimationTimer,
  describe,
  expect,
  expectEventually,
  getTestComponent,
  isViewMountedNatively,
  mockAnimationTimer,
  recordAnimationUpdates,
  render,
  test,
  waitForAnimationUpdates,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';
import { runOnUIBlocking } from '../../../ReJest/utils/runOnUIBlocking';
import {
  AssignAnimationExample,
  AssignValueExample,
  EnteringExample,
  ExitingExample,
  LayoutExample,
} from './Components';
import { Snapshot } from './StrictMode.snapshot';

describe('StrictMode', () => {
  test('Run animation - assign value', async () => {
    const snapshot = Snapshot.assignValue;
    await mockAnimationTimer();
    const updateContainer = await recordAnimationUpdates();

    await render(<AssignValueExample />);
    await waitForAnimationUpdates(snapshot.length);

    const jsUpdates = await updateContainer.getUpdates();
    const nativeUpdates = await updateContainer.getNativeSnapshots();
    expect(jsUpdates).toMatchSnapshots(snapshot);
    expect(jsUpdates).toMatchNativeSnapshots(nativeUpdates);
  });

  test('Run animation - assign animation', async () => {
    const snapshot = Snapshot.assignAnimation;
    await mockAnimationTimer();
    const updateContainer = await recordAnimationUpdates();

    await render(<AssignAnimationExample />);
    await waitForAnimationUpdates(snapshot.length);

    const jsUpdates = await updateContainer.getUpdates();
    const nativeUpdates = await updateContainer.getNativeSnapshots();
    expect(jsUpdates).toMatchSnapshots(snapshot);
    expect(jsUpdates).toMatchNativeSnapshots(nativeUpdates);
  });

  test('Entering animation', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    await render(<EnteringExample />);
    await waitForFrames(3);
    const tag = getTestComponent('box').getTag();
    await expectOpacityFrames(tag, Snapshot.entering);
  });

  test('Layout animation', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    await render(<LayoutExample moved={false} />);
    await waitForFrames(3);
    const box = getTestComponent('box');
    await render(<LayoutExample moved />);
    await waitForFrames(3);

    for (const [index, frame] of Snapshot.layout.entries()) {
      if (index > 0) {
        await advanceAnimationTimer(16);
      }
      const props = await box.getMountedViewProps();
      expect(props?.x).toBe(frame.originX, ComparisonMode.PIXEL);
      expect(props?.y).toBe(frame.originY, ComparisonMode.PIXEL);
      expect(props?.width).toBe(frame.width, ComparisonMode.PIXEL);
      expect(props?.height).toBe(frame.height, ComparisonMode.PIXEL);
    }
  });

  test('Exiting animation', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    await render(<ExitingExample visible />);
    await waitForFrames(3);
    const tag = getTestComponent('box').getTag();
    await render(<ExitingExample visible={false} />);
    await waitForFrames(3);

    await expectOpacityFrames(tag, Snapshot.exiting.slice(0, -1));
    await advanceAnimationTimer(16);
    await expectEventually(() => isViewMountedNatively(tag)).toBe(false);
  });
});

async function expectOpacityFrames(tag: number, frames: { opacity: number }[]) {
  for (const [index, frame] of frames.entries()) {
    if (index > 0) {
      await advanceAnimationTimer(16);
    }
    const props = await runOnUIBlocking(() => {
      'worklet';
      return global._obtainMountedViewProps(tag, false);
    });
    expect(props?.opacity).toBe(frame.opacity, ComparisonMode.FLOAT_DISTANCE);
  }
}
