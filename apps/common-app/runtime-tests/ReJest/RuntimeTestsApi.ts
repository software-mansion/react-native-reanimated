import type { Component, ReactElement } from 'react';
import type { SharedValue } from 'react-native-reanimated';
import type { WorkletRuntime } from 'react-native-worklets';

import type { ValueGetter } from './matchers/EventualMatchers';
import type { TestComponent } from './TestComponent';
import { TestRunner } from './TestRunner/TestRunner';
import type {
  DefaultValue,
  MaybeAsync,
  TestConfiguration,
  TestValue,
} from './types';
import { DescribeDecorator, TestDecorator } from './types';
import {
  waitForFrames as waitForFramesImpl,
  waitUntilSettled as waitUntilSettledImpl,
} from './utils/waitForFrames';

export { Presets } from './Presets';
export { isFullRun } from './utils/fullRun';
export { isViewMountedNatively } from './utils/nativeViewHierarchy';

const testRunner = new TestRunner();
const windowDimensionsMocker = testRunner.getWindowDimensionsMocker();
const animationRecorder = testRunner.getAnimationUpdatesRecorder();
const valueRegistry = testRunner.getValueRegistry();
const testSuiteBuilder = testRunner.getTestSuiteBuilder();
const callTrackerRegistry = testRunner.getCallTrackerRegistry();
const notificationRegistry = testRunner.getNotificationRegistry();

type DescribeFunction = (name: string, buildSuite: MaybeAsync<void>) => void;
type TestFunction = (name: string, buildTest: MaybeAsync<void>) => void;
type TestEachFunction = <T>(
  examples: Array<T>
) => (
  name: string,
  testCase: (example: T, index: number) => void | Promise<void>
) => void;
type DecoratedTestFunction = TestFunction & { each: TestEachFunction };

const describeBasic = (name: string, buildSuite: MaybeAsync<void>) => {
  testSuiteBuilder.describe(name, buildSuite, null);
};

export const describe = <
  DescribeFunction & Record<DescribeDecorator, DescribeFunction>
>describeBasic;
describe.skip = (name, buildSuite) => {
  testSuiteBuilder.describe(name, buildSuite, DescribeDecorator.SKIP);
};
describe.only = (name, buildSuite) => {
  testSuiteBuilder.describe(name, buildSuite, DescribeDecorator.ONLY);
};

const testBasic: DecoratedTestFunction = (
  name: string,
  testCase: MaybeAsync<void>
) => {
  testSuiteBuilder.test(name, testCase, null);
};
testBasic.each = <T>(examples: Array<T>) => {
  return testSuiteBuilder.testEach(examples, null);
};
const testSkip: DecoratedTestFunction = (
  name: string,
  testCase: MaybeAsync<void>
) => {
  testSuiteBuilder.test(name, testCase, TestDecorator.SKIP);
};
testSkip.each = <T>(examples: Array<T>) => {
  return testSuiteBuilder.testEach(examples, TestDecorator.SKIP);
};
const testOnly: DecoratedTestFunction = (
  name: string,
  testCase: MaybeAsync<void>
) => {
  testSuiteBuilder.test(name, testCase, TestDecorator.ONLY);
};
testOnly.each = <T>(examples: Array<T>) => {
  return testSuiteBuilder.testEach(examples, TestDecorator.ONLY);
};
const testFailing: DecoratedTestFunction = (
  name: string,
  testCase: MaybeAsync<void>
) => {
  testSuiteBuilder.test(name, testCase, TestDecorator.FAILING);
};
testFailing.each = <T>(examples: Array<T>) => {
  return testSuiteBuilder.testEach(examples, TestDecorator.FAILING);
};

type TestType = DecoratedTestFunction &
  Record<
    TestDecorator.SKIP | TestDecorator.ONLY | TestDecorator.FAILING,
    DecoratedTestFunction
  >;

export const test = <TestType>testBasic;
test.skip = testSkip;
test.only = testOnly;
test.failing = testFailing;

export function allowUncaughtFatalErrors(messageSubstring: string) {
  testRunner.allowUncaughtFatalErrors(messageSubstring);
}

export function beforeAll(job: MaybeAsync<void>) {
  testSuiteBuilder.beforeAll(job);
}

export function afterAll(job: MaybeAsync<void>) {
  testSuiteBuilder.afterAll(job);
}

export function beforeEach(job: MaybeAsync<void>) {
  testSuiteBuilder.beforeEach(job);
}

export function afterEach(job: MaybeAsync<void>) {
  testSuiteBuilder.afterEach(job);
}

export async function render(component: ReactElement<Component> | null) {
  return testRunner.render(component);
}

export async function clearRenderOutput() {
  return testRunner.clearRenderOutput();
}

export function useTestRef(name: string) {
  return testRunner.useTestRef(name);
}

// eslint-disable-next-line @typescript-eslint/unbound-method
const testRunnerCallTrackerFn = callTrackerRegistry.callTracker;
export function callTracker(name: string) {
  'worklet';
  return testRunnerCallTrackerFn(name);
}

export function callTrackerFn(name: string) {
  'worklet';
  return () => {
    'worklet';
    testRunnerCallTrackerFn(name);
  };
}

export async function getTrackerCallCount(name: string) {
  return await callTrackerRegistry.getTrackerCallCount(name);
}

export function registerValue<TValue = unknown>(
  name: string,
  value: SharedValue<TValue>
) {
  return valueRegistry.registerValue(name, value);
}

export function expectSharedValue(name: string) {
  return testRunner.expectSharedValue(name);
}

export async function getSharedValue<TValue extends TestValue>(name: string) {
  return valueRegistry.getOnJS<TValue>(name);
}

export function getTestComponent(name: string): TestComponent {
  return testRunner.getTestComponent(name);
}

export async function runTests() {
  return testRunner.runTests();
}

export function importRuntimeTestSuite(name: string, importTest: () => void) {
  testSuiteBuilder.importRuntimeTestSuite(name, importTest);
}

export function reloadAndResume(resumeFromSuite: string) {
  return testRunner.reloadAndResume(resumeFromSuite);
}

export async function waitForFrames(count?: number, timeout?: number) {
  return waitForFramesImpl(count, timeout);
}

export async function waitUntilSettled<TValue>(
  read: () => TValue | Promise<TValue>,
  options?: { timeout?: number; stableFrames?: number }
) {
  return waitUntilSettledImpl(read, options);
}

export async function wait(delay: number) {
  await animationRecorder.wait(delay);
}

export async function waitForAnimationUpdates(updatesCount: number) {
  await animationRecorder.waitForAnimationUpdates(updatesCount);
}

// eslint-disable-next-line @typescript-eslint/unbound-method
const testRunnerNotifyFn = notificationRegistry.notify;
export function notify(name: string) {
  'worklet';
  return testRunnerNotifyFn(name);
}

export async function waitForNotification(
  name: string,
  timeout: number | undefined = 10_000
) {
  return notificationRegistry.waitForNotification(name, timeout);
}

export async function waitForNotifications(
  names: string[],
  timeout: number | undefined = 10_000
) {
  return notificationRegistry.waitForNotifications(names, timeout);
}

export function useWorkletRuntimes(
  count: number,
  assign: (runtimes: WorkletRuntime[]) => void
) {
  testSuiteBuilder.useWorkletRuntimes(count, assign);
}

export function getWorkletRuntimes(count: number) {
  return testRunner.getWorkletRuntimes(count);
}

export function getSharedTestWorkletRuntime() {
  return testRunner.getSharedTestWorkletRuntime();
}

export function expect(value: TestValue) {
  return testRunner.expect(value);
}

export function expectEventually(getValue: ValueGetter, timeout?: number) {
  return testRunner.expectEventually(getValue, timeout);
}

export function configure(config: TestConfiguration) {
  return testRunner.configure(config);
}

export function createTestValue<T = DefaultValue>(defaultValue: T) {
  return testRunner.createTestValue<T>(defaultValue);
}

/**
 * Replaces the animation clock until the test ends. By default, the clock
 * starts at 0 and each frame adds 16 ms. With `autoAdvance: false`, the clock
 * stays at a nonzero start time until `advanceAnimationTimer` adds time. Each
 * call resets the clock.
 */
export async function mockAnimationTimer({
  autoAdvance = true,
}: { autoAdvance?: boolean } = {}) {
  await animationRecorder.mockAnimationTimer(autoAdvance);
}

/**
 * Adds the time in one step, then waits 3 frames. A timing animation is at the
 * new time after the first frame. A spring adds at most 64 ms in one frame, so
 * advance a spring in steps of 64 ms or less.
 */
export async function advanceAnimationTimer(milliseconds: number) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new Error('Animation time must be finite and nonnegative.');
  }
  await animationRecorder.advanceAnimationTimer(milliseconds);
  await waitForFramesImpl(3);
}

export async function unmockAnimationTimer() {
  await animationRecorder.unmockAnimationTimer();
}

export async function mockWindowDimensions() {
  await windowDimensionsMocker.mockWindowDimensions();
}

export async function unmockWindowDimensions() {
  await windowDimensionsMocker.unmockWindowDimensions();
}

export async function recordAnimationUpdates() {
  return animationRecorder.recordAnimationUpdates();
}

export async function stopRecordingAnimationUpdates() {
  await animationRecorder.stopRecordingAnimationUpdates();
}

export function createOrderConstraint() {
  return testRunner.createOrderConstraint();
}
