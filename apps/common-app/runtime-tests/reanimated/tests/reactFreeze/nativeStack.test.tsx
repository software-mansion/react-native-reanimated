import {
  clearRenderOutput,
  describe,
  expect,
  expectEventually,
  test,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import {
  ALIGNED,
  ALIGNMENT_WATCH_MS,
  describeSharedCases,
  driftReport,
  expectAllBoxesToFinish,
  expectSwitchToSurvive,
  FREEZE_MS,
  goHome,
  IN_RANGE,
  leakingRegistries,
  mountNavigator,
  navigatorDriver,
  NO_LEAKS,
  ON_TIME,
  pastHalfwayReport,
  press,
  readBoxes,
  SCREEN_1_TO_SCREEN_2,
  SCREEN_2_TO_SCREEN_3,
  SHORT_FREEZE_MS,
  travelReport,
  waitForControl,
  worstAlignmentReport,
} from './fixture';

// The fixture frozen by pushing a native stack screen over it.

// UIKit's push and pop transitions on a busy CI Mac.
const ANIMATED_REATTACH_TIMEOUT_MS = 10000;

describeSharedCases(navigatorDriver);

describe('react-freeze *under a native stack only*', () => {
  /** Home -> 1 -> 2 -> 3, dwelling on each one. */
  async function goThreeScreensDeep(dwellMs: number) {
    await navigatorDriver.freeze();
    await wait(dwellMs);
    await press(SCREEN_1_TO_SCREEN_2);
    await waitForControl(SCREEN_2_TO_SCREEN_3, true);
    await wait(dwellMs);
    await press(SCREEN_2_TO_SCREEN_3);
    await waitForControl('screen3/goBack', true);
    await wait(dwellMs);
  }

  test('the boxes keep animating three screens deep', async () => {
    await navigatorDriver.mount();
    expect(await worstAlignmentReport(ALIGNMENT_WATCH_MS)).toBe(ALIGNED);

    const before = await readBoxes();

    await goThreeScreensDeep(FREEZE_MS / 3);
    await goHome();

    const after = await readBoxes();

    // Home freezes once however deep the stack goes.
    expect(await worstAlignmentReport(ALIGNMENT_WATCH_MS)).toBe(ALIGNED);
    expect(pastHalfwayReport(after)).toBe(IN_RANGE);
    expect(travelReport(before, after)).toBe(ON_TIME);

    await expectAllBoxesToFinish();
  });

  test('the switch keeps its state three screens deep', async () => {
    await navigatorDriver.mount();
    await expectSwitchToSurvive(async () => {
      await goThreeScreensDeep(SHORT_FREEZE_MS / 3);
      await goHome();
    });
  });

  test('a second round trip picks up where the first one left off', async () => {
    await navigatorDriver.mount();

    const baseline = await readBoxes();
    let previous = baseline;

    for (let trip = 0; trip < 2; trip++) {
      await navigatorDriver.freeze();
      await wait(SHORT_FREEZE_MS);
      await navigatorDriver.thaw();

      const current = await readBoxes();
      expect(driftReport(baseline, current)).toBe(ALIGNED);
      expect(travelReport(previous, current)).toBe(ON_TIME);
      previous = current;
    }

    await expectAllBoxesToFinish();
  });

  // Freezes and thaws while home slides out and back in. Only checks that a
  // slow transition cannot break.
  test('the boxes stay aligned across an animated push and pop', async () => {
    await mountNavigator({ animated: true });

    const before = await readBoxes();

    await navigatorDriver.freeze();
    await wait(SHORT_FREEZE_MS);
    await goHome(ANIMATED_REATTACH_TIMEOUT_MS);

    expect(driftReport(before, await readBoxes())).toBe(ALIGNED);
    await expectAllBoxesToFinish();

    await clearRenderOutput();
    await expectEventually(leakingRegistries).toBe(NO_LEAKS);
  });

  test('unmounting the navigator three screens deep leaves no records behind', async () => {
    await navigatorDriver.mount();
    await goThreeScreensDeep(SHORT_FREEZE_MS / 3);

    await clearRenderOutput();

    await expectEventually(leakingRegistries).toBe(NO_LEAKS);
  });
});
