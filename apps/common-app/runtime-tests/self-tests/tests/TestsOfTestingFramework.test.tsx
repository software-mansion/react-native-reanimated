import React, { useEffect } from 'react';
import { Text, View, StyleSheet } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  makeMutable,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRuntime, scheduleOnUI } from 'react-native-worklets';

import {
  advanceAnimationTimer,
  allowUncaughtFatalErrors,
  mockAnimationTimer,
  waitForFrames,
  callTracker,
  callTrackerFn,
  clearRenderOutput,
  describe,
  expect,
  expectSharedValue,
  getTestComponent,
  getTrackerCallCount,
  getWorkletRuntimesFromPool,
  notify,
  Presets,
  recordAnimationUpdates,
  registerValue,
  reloadAndResume,
  render,
  test,
  createOrderConstraint,
  useTestRef,
  createTestValue,
  wait,
  waitForNotifications,
  waitForNotification,
} from '../../ReJest/RuntimeTestsApi';
import { TestSummaryLogger } from '../../ReJest/TestRunner/TestSummaryLogger';
import type { TestSuite } from '../../ReJest/types';
import { ComparisonMode } from '../../ReJest/types';
import {
  applyIsolationCheck,
  REANIMATED_ISOLATION_FAILURE,
} from '../../ReJest/utils/isolationCheck';
import { runOnUIBlocking } from '../../ReJest/utils/runOnUIBlocking';
import { Snapshots } from './TestsOfTestingFramework.snapshot';

const AnimatedComponent = () => {
  const widthSV = useSharedValue(0);
  const ref = useTestRef('BrownComponent');
  const ref2 = useTestRef('GreenComponent');

  const animatedStyle1 = useAnimatedStyle(() => {
    callTracker('useAnimatedStyleTracker');
    return {
      width: withTiming(
        widthSV.value,
        { duration: 500 },
        callTrackerFn('withTimingTracker')
      ),
    };
  });

  const animatedStyle2 = useAnimatedStyle(() => {
    callTracker('useAnimatedStyleTracker');
    return {
      height: withTiming(widthSV.value, { duration: 500 }),
    };
  });

  useEffect(() => {
    widthSV.value = 100;
  }, [widthSV]);

  return (
    <View style={styles.container}>
      <Animated.View
        ref={ref}
        style={[styles.brownComponent, animatedStyle1]}
      />
      <Animated.View
        ref={ref2}
        style={[styles.greenComponent, animatedStyle2]}
      />
    </View>
  );
};

const RECORDED_ANIMATION_MS = 500;

const SingleAnimatedView = () => {
  const ref = useTestRef('SingleAnimatedView');
  const widthSV = useSharedValue(0);

  const animatedStyle = useAnimatedStyle(() => ({
    width: withTiming(widthSV.value, { duration: RECORDED_ANIMATION_MS }),
  }));

  useEffect(() => {
    widthSV.value = 100;
  }, [widthSV]);

  return (
    <View style={styles.container}>
      <Animated.View ref={ref} style={[styles.brownComponent, animatedStyle]} />
    </View>
  );
};

const AnimatedComponentWithNotify = () => {
  const widthSV = useSharedValue(0);
  const ref = useTestRef('BrownComponent');

  const style = useAnimatedStyle(() => {
    return {
      width: withTiming(widthSV.value, { duration: 500 }),
    };
  });

  useEffect(() => {
    widthSV.value = 100;

    setTimeout(() => {
      notify('notifyJS');
      scheduleOnUI(() => {
        notify('notifyUI');
      });
    }, 1000);
  }, [widthSV]);

  return (
    <View style={styles.container}>
      <Animated.View ref={ref} style={[styles.brownComponent, style]} />
    </View>
  );
};

const SharedValueComponent = ({ initialValue }: { initialValue: any }) => {
  const sharedValue = useSharedValue(initialValue);
  registerValue('sv', sharedValue);
  return <Text>{initialValue}</Text>;
};

const LayoutAnimation = () => {
  const ref = useTestRef('LayoutAnimation');

  return (
    <View style={styles.container}>
      <Animated.View
        ref={ref}
        entering={FadeIn}
        style={styles.layoutAnimationComponent}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'column',
    backgroundColor: 'beige',
  },
  brownComponent: {
    width: 0,
    height: 80,
    backgroundColor: 'chocolate',
    margin: 30,
  },
  greenComponent: {
    width: 80,
    height: 0,
    backgroundColor: 'green',
    margin: 30,
  },
  layoutAnimationComponent: {
    top: 41,
    left: 42,
    width: 50,
    height: 50,
    backgroundColor: 'chocolate',
    margin: 10,
  },
});

describe('Wardrobe with drawers', () => {
  describe('Drawer *****1*****, with boxes', () => {
    describe('Box *****1*****, with books', () => {
      describe('Book *****1*****, with pages', () => {
        describe('Page *****1*****', () => {
          test('Test 1 of page 1 of book 1 of box 1 of drawer 1 - ✅ ', async () => {
            await render(<AnimatedComponent />);
            await wait(10);
            expect(1).toBe(1);
          });

          test('Test 2 of page 1 of book 1 of box 1 of drawer 1 - ✅ ', async () => {
            await render(<AnimatedComponent />);
            await wait(10);
            expect(1).toBe(1);
          });
        });

        describe.skip('Page *****2*****', () => {
          test('Test 1 of page 2 of book 1 of box 1 of drawer 1 - ✅ ', async () => {
            await render(<AnimatedComponent />);
            await wait(10);
            expect(1).toBe(1);
          });

          test('Test 2 of page 2 of book 1 of box 1 of drawer 1 - ✅', async () => {
            await render(<AnimatedComponent />);
            await wait(10);
            expect(1).toBe(1);
          });
        });
      });
    });
  });
  describe('Drawer *****2*****, with boxes', () => {
    describe('Box *****1*****, with books', () => {
      describe('Book *****1*****, with pages', () => {
        describe('Page *****1*****', () => {});

        describe('Page *****2*****', () => {
          test('Test 1 of page 2 of book 1 of box 1 of drawer  - ✅', async () => {
            await render(<AnimatedComponent />);
            await wait(10);
            expect(1).toBe(1);
          });

          test('Test 2 of page 2 of book 1 of box 1 of drawer 2 - ✅', async () => {
            await render(<AnimatedComponent />);
            await wait(10);
            expect(1).toBe(1);
          });
        });
      });
    });
  });
});

describe('Tests of Test Framework', () => {
  test('changes clock mode when the animation timer is mocked again', async () => {
    const readClock = () =>
      runOnUIBlocking(() => {
        'worklet';
        return global.mockedAnimationTimestamp;
      });
    await mockAnimationTimer();
    await waitForFrames(3);
    expect((await readClock())! > 0).toBe(true);
    await mockAnimationTimer({ autoAdvance: false });
    const frozenStart = (await readClock())!;
    expect(frozenStart > 0).toBe(true);
    await waitForFrames(3);
    expect(await readClock()).toBe(frozenStart);
    await advanceAnimationTimer(100);
    expect(await readClock()).toBe(frozenStart + 100);
    await mockAnimationTimer();
    await waitForFrames(3);
    expect((await readClock())! < frozenStart).toBe(true);
    await mockAnimationTimer({ autoAdvance: false });
    await waitForFrames(3);
    expect(await readClock()).toBe(frozenStart);
  });

  test('keeps a timing animation continuous when it restarts on the frozen clock', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    const value = makeMutable(0);
    const start = () =>
      runOnUIBlocking(() => {
        'worklet';
        value.value = withTiming(100, {
          duration: 1000,
          easing: Easing.linear,
        });
      });
    await start();
    await advanceAnimationTimer(500);
    await start();
    await advanceAnimationTimer(500);
    expect(
      await runOnUIBlocking(() => {
        'worklet';
        return value.value;
      })
    ).toBe(100);
  });

  test('Test  comparators - ✅', () => {
    expect(1).toBe(1.0);
    expect(2).not.toBe(1.0);

    expect(1).not.toBe('1');
    expect('1').toBe(1);

    expect('cornflowerblue').not.toBe('#6495edff');
    expect('cornflowerblue').toBe('#6495edff', ComparisonMode.COLOR);

    expect({ backgroundColor: 'cornflowerblue' }).toBe({
      backgroundColor: '#6495edff',
    });
    expect({ width: 'cornflowerblue' }).not.toBe({ width: '#6495edff' });

    expect(2).toBeWithinRange(1, 3);
    expect(2).toBeWithinRange(1.99999999, 2.0000001);
    expect(2).toBeWithinRange(2, 2);

    expect(null).toBeNullable();
    expect(undefined).toBeNullable();
    expect([]).not.toBeNullable();
    expect(0).not.toBeNullable();
  });
  test.failing('Test comparators - ❌', () => {
    expect(0).toBeNullable();
    expect(2).not.toBeWithinRange(1.99999999, 2.0000001);
  });

  test.failing('withTiming - ❌', async () => {
    await render(<AnimatedComponent />);
    const component = getTestComponent('BrownComponent');
    await wait(600);
    expect(await component.getAnimatedStyle('width')).toBe(
      123,
      ComparisonMode.NUMBER
    );
  });

  test.failing('withTiming - ❌', async () => {
    await render(<AnimatedComponent />);
    const component = getTestComponent('BrownComponent');
    await wait(600);
    expect(await component.getAnimatedStyle('width')).not.toBe(100);
  });

  test('withTiming - ✅', async () => {
    await render(<AnimatedComponent />);
    const component = getTestComponent('BrownComponent');
    await wait(600);
    expect(await component.getAnimatedStyle('width')).not.toBe(123);
  });

  test('withTiming - ✅', async () => {
    await render(<AnimatedComponent />);
    const component = getTestComponent('BrownComponent');
    await wait(600);
    expect(await component.getAnimatedStyle('width')).toBe(100);
  });

  test.failing('withTiming - expect callback call - ❌', async () => {
    await render(<AnimatedComponent />);
    await wait(600);
    expect(await getTrackerCallCount('useAnimatedStyleTracker')).toBeCalled(4);

    expect(await getTrackerCallCount('useAnimatedStyleTracker')).toBeCalledUI(
      0
    );
    expect(await getTrackerCallCount('useAnimatedStyleTracker')).toBeCalledJS(
      1
    );

    expect(await getTrackerCallCount('withTimingTracker')).toBeCalledUI(2);
    expect(await getTrackerCallCount('withTimingTracker')).toBeCalledJS(100);
  });

  test('withTiming - test number preset - ✅', async () => {
    for (const preset of Presets.numbers) {
      /*
        This test checks the value of sharedValue after the component mounts. Therefore, we need to clear the render output to ensure that a new component will be fully mounted, not just rerendered.
      */
      await clearRenderOutput();
      await render(<SharedValueComponent initialValue={preset} />);
      await expectSharedValue('sv').toBe(preset, ComparisonMode.NUMBER);
    }
  });

  test('layoutAnimation - top & left - ✅', async () => {
    await render(<LayoutAnimation />);
    const component = getTestComponent('LayoutAnimation');
    await wait(600);
    expect(await component.getAnimatedStyle('top')).toBe(51);
    expect(await component.getAnimatedStyle('left')).toBe(52);
  });

  test('layoutAnimation - opacity - ✅', async () => {
    await render(<LayoutAnimation />);
    const component = getTestComponent('LayoutAnimation');
    await wait(600);
    expect(await component.getAnimatedStyle('opacity')).toBe(1);
  });

  test('getUpdates and getNativeSnapshots - a second read sees updates recorded after the first - ✅', async () => {
    await mockAnimationTimer({ autoAdvance: false });
    const updates = await recordAnimationUpdates();
    await render(<SingleAnimatedView />);
    await advanceAnimationTimer(RECORDED_ANIMATION_MS / 2);
    const firstCount = (await updates.getUpdates()).length;
    const firstNativeCount = (await updates.getNativeSnapshots()).length;
    await advanceAnimationTimer(RECORDED_ANIMATION_MS / 2);
    const secondCount = (await updates.getUpdates()).length;
    const secondNativeCount = (await updates.getNativeSnapshots()).length;
    expect(secondCount > firstCount).toBe(true);
    expect(secondNativeCount > firstNativeCount).toBe(true);
  });

  test('getUpdates - reports that nothing was recorded - ✅', async () => {
    const updates = await recordAnimationUpdates();
    let message = '';
    try {
      await updates.getUpdates();
    } catch (error) {
      message = String(error);
    }
    expect(message.includes('No updates were recorded')).toBe(true);
  });

  // TODO: Fix these tests - tag is not passed to _updateProps, so the recordAnimationUpdates function always receives tag as undefined
  // Uncomment tests when fixed
  // test('withTiming - match snapshot - ✅', async () => {
  //   await mockAnimationTimer();
  //   const updatesContainer = await recordAnimationUpdates();
  //   await render(<AnimatedComponent />);
  //   await wait(1000);

  //   const brownComponent = getTestComponent('BrownComponent');
  //   const brownNative = await updatesContainer.getNativeSnapshots(brownComponent);
  //   expect(await updatesContainer.getUpdates(brownComponent)).toMatchSnapshots(Snapshots.brownComponent);
  //   expect(await updatesContainer.getUpdates(brownComponent)).toMatchNativeSnapshots(brownNative);

  //   const greenComponent = getTestComponent('GreenComponent');
  //   const greenNative = await updatesContainer.getNativeSnapshots(greenComponent);
  //   expect(await updatesContainer.getUpdates(greenComponent)).toMatchSnapshots(Snapshots.greenComponent);
  //   expect(await updatesContainer.getUpdates(greenComponent)).toMatchNativeSnapshots(greenNative);
  // });

  // test('withTiming - match snapshot - ❌', async () => {
  //   await mockAnimationTimer();
  //   const updatesContainer = await recordAnimationUpdates();
  //   await render(<AnimatedComponent />);
  //   await wait(1000);

  //   const brownComponent = getTestComponent('BrownComponent');
  //   const greenComponent = getTestComponent('GreenComponent');

  //   expect(await updatesContainer.getUpdates(brownComponent)).toMatchSnapshots(Snapshots.greenComponent);

  //   const greenNative = await updatesContainer.getNativeSnapshots(greenComponent);
  //   expect(await updatesContainer.getUpdates(brownComponent)).toMatchNativeSnapshots(greenNative);
  // });

  // test('layoutAnimation - entering - ✅', async () => {
  //   await mockAnimationTimer();
  //   const updatesContainer = await recordAnimationUpdates();
  //   await render(<LayoutAnimation />);
  //   await wait(600);
  //   expect(await updatesContainer.getUpdates()).toMatchSnapshots(Snapshots.layoutAnimation);
  // });

  test('withTiming - notify - ✅', async () => {
    await render(<AnimatedComponentWithNotify />);
    const component = getTestComponent('BrownComponent');
    await waitForNotification('notifyJS');
    await waitForNotification('notifyUI');
    expect(await component.getAnimatedStyle('width')).toBe(100);
  });

  describe('Uncaught fatal errors', () => {
    test.failing(
      'a fatal error passed to the global error handler fails the test - ❌',
      () => {
        const { ErrorUtils } = globalThis as unknown as {
          ErrorUtils: {
            getGlobalHandler: () => (error: Error, isFatal?: boolean) => void;
          };
        };
        ErrorUtils.getGlobalHandler()(new Error('OH, NO!'), true);
      }
    );

    test('a non-fatal error passed to the global error handler does not fail the test - ✅', () => {
      const { ErrorUtils } = globalThis as unknown as {
        ErrorUtils: {
          getGlobalHandler: () => (error: Error, isFatal?: boolean) => void;
        };
      };
      ErrorUtils.getGlobalHandler()(new Error('OH, NO!'), false);
    });

    test('an allowed fatal error does not fail the test - ✅', () => {
      allowUncaughtFatalErrors('OH, NO! (allowed)');
      const { ErrorUtils } = globalThis as unknown as {
        ErrorUtils: {
          getGlobalHandler: () => (error: Error, isFatal?: boolean) => void;
        };
      };
      ErrorUtils.getGlobalHandler()(new Error('OH, NO! (allowed)'), true);
    });

    (__DEV__ ? test.failing : test.skip)(
      'an error thrown in a worklet on the UI Runtime fails the test - ❌',
      async () => {
        scheduleOnUI(() => {
          'worklet';
          throw new Error('OH, NO! (UI Runtime)');
        });
        await waitForFrames(5);
      }
    );
  });

  describe('Test .toThrowSynchronously()', () => {
    test('Throw error with error message - ✅', () => {
      expect(() => {
        throw new Error('OH, NO!');
      }).toThrowSynchronously('OH, NO!');
    });

    test('Throw error with no error message - ✅', () => {
      expect(() => {
        throw new Error('OH, NO!');
      }).toThrowSynchronously();
    });

    test.failing('Throw error with a different message - ❌', () => {
      expect(() => {
        throw new Error('OH, NO!');
      }).toThrowSynchronously('OH, YES!');
    });

    test.failing('No throw - ❌', () => {
      expect(() => {}).toThrowSynchronously();
    });

    test('No throw with negation - ✅', () => {
      expect(() => {}).not.toThrowSynchronously();
    });
  });

  describe('Test .toThrow()', () => {
    test('Warn with no error message - ✅', async () => {
      await expect(() => {
        console.warn('OH, NO!');
      }).toThrow();
    });

    test.failing('Warn with no error message - ❌', async () => {
      await expect(() => {}).toThrow();
    });

    test('Warn with no error message and negation - ✅', async () => {
      await expect(() => {}).not.toThrow();
    });

    test('Warn with error message - ✅', async () => {
      await expect(() => {
        console.warn('OH, NO!');
      }).toThrow('OH, NO!');
    });

    test.failing('Warn with error message - ❌', async () => {
      await expect(() => {
        console.warn('OH, NO!');
      }).toThrow('OH, YES!');
    });

    test('console.error with no error message - ✅', async () => {
      await expect(() => {
        console.error('OH, NO!');
      }).toThrow();
    });

    test('console.error with error message - ✅', async () => {
      await expect(() => {
        console.error('OH, NO!');
      }).toThrow('OH, NO!');
    });

    test.failing('console.error with error message - ❌', async () => {
      await expect(() => {
        console.error('OH, NO!');
      }).toThrow('OH, YES!');
    });

    test('Throw error with no error message - ✅', async () => {
      await expect(() => {
        throw new Error('OH, NO!');
      }).toThrow();
    });

    test('Throw error with error message - ✅', async () => {
      await expect(() => {
        throw new Error('OH, NO!');
      }).toThrow('OH, NO!');
    });

    test.failing('Throw error with error message - ❌', async () => {
      await expect(() => {
        throw new Error('OH, NO!');
      }).toThrow('OH, YES!');
    });

    test('reloadAndResume from a suite with a completed test case', async () => {
      await expect(() => reloadAndResume('self-tests')).toThrow(
        'test case(s) of this suite already finished'
      );
    });

    test('reload summary leaves out the skipped test cases of the resumed suite', () => {
      const logger = new TestSummaryLogger();
      logger.countSkippedTestSuiteTests(
        makeTestSuite('earlier', [false, false], true)
      );
      logger.countSkippedTestSuiteTests(
        makeTestSuite('resumed', [true, false, true])
      );
      logger.countSkippedTestSuiteTests(makeTestSuite('resumed', [true], true));
      expect(logger.getSummary().skipped).toBe(5);
      expect(logger.getSummaryBeforeRuntimeTestSuite('resumed').skipped).toBe(
        2
      );
      expect(logger.getSummaryBeforeRuntimeTestSuite('other').skipped).toBe(5);
    });

    test('isolation check adds a failure when Reanimated is forbidden but loaded', () => {
      const summary = {
        passed: 3,
        failed: 1,
        skipped: 2,
        failedTests: ['earlier failure'],
        failures: [{ suite: 'suite', name: 'earlier failure', errors: [] }],
        durationMs: 10,
      };
      expect(applyIsolationCheck(summary, false)).toBe(summary);
      const checked = applyIsolationCheck(summary, true);
      expect(checked.failed).toBe(2);
      expect(checked.failedTests.length).toBe(2);
      expect(checked.failedTests[1]).toBe(REANIMATED_ISOLATION_FAILURE);
      expect(checked.failures.length).toBe(2);
      expect(checked.failures[1].name).toBe(REANIMATED_ISOLATION_FAILURE);
      expect(summary.failed).toBe(1);
      expect(summary.failures.length).toBe(1);
    });

    test('useTestState', async () => {
      const [state1, setState1] = createTestValue('not_ok');
      setState1('ok');

      const [state2, setState2] = createTestValue('not_ok');
      const notification2 = 'notification2';
      scheduleOnUI(() => {
        setState2('ok', notification2);
      });

      const [state3, setState3] = createTestValue('not_ok');
      const notification3 = 'notification3';
      const [rt] = getWorkletRuntimesFromPool(1);
      scheduleOnRuntime(rt, () => {
        'worklet';
        setState3('ok', notification3);
      });

      await waitForNotifications([notification2, notification3]);
      expect(state1.value).toBe('ok');
      expect(state2.value).toBe('ok');
      expect(state3.value).toBe('ok');
    });

    test('useOrderConstraint', async () => {
      const [confirmedOrder, order] = createOrderConstraint();
      order(1);
      order(2);
      order(3, 'finish');
      await waitForNotification('finish');
      expect(confirmedOrder.value).toBe(3);
    });
  });

  describe('waitForFrames', () => {
    test('waits for distinct UI frames, and the UI frame after them comes', async () => {
      const timestamps = await waitForFrames(3);
      const [next] = await waitForFrames(1);

      expect(timestamps.length).toBe(3);
      expect(
        [...timestamps, next].every(
          (timestamp, frame, all) => frame === 0 || timestamp > all[frame - 1]
        )
      ).toBe(true);
    });
  });
});

function makeTestSuite(
  runtimeTestSuiteName: string,
  skippedCases: boolean[],
  skip = false
): TestSuite {
  return {
    name: runtimeTestSuiteName,
    buildSuite: () => {},
    nestingLevel: 1,
    runtimeTestSuiteName,
    skip,
    testCases: skippedCases.map((skipCase, index) => ({
      name: `${runtimeTestSuiteName} ${index}`,
      run: () => {},
      componentsRefs: {},
      callsRegistry: {},
      errors: [],
      skip: skipCase,
    })),
  };
}
