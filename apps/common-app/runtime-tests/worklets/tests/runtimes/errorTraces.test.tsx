import {
  runOnMainSync,
  runOnUISync,
  scheduleOnUI,
  scheduleOnRuntime,
  runOnRuntimeSync,
  scheduleOnMain,
} from 'react-native-worklets';

import {
  describe,
  test,
  beforeEach,
  afterEach,
  expect,
  notify,
  waitForNotification,
  getWorkletRuntimesFromPool,
} from '../../../ReJest/RuntimeTestsApi';

declare global {
  var __reportFatalRemoteError:
    | ((error: Error, _: boolean) => void)
    | undefined;
}

const originalReportFatalRemoteError = globalThis.__reportFatalRemoteError;

describe('Error traces from UI', () => {
  let errorData: Error | null = null;

  const [testRuntime] = getWorkletRuntimesFromPool(1);

  beforeEach(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    globalThis.__reportFatalRemoteError = (a: Error, _: boolean) => {
      errorData = a;
      notify('errorReported');
    };
  });

  afterEach(() => {
    globalThis.__reportFatalRemoteError = originalReportFatalRemoteError;
  });

  test('[UI] tag gets added to stack trace', () => {
    const badFn = (callback: () => void) => {
      'worklet';
      callback();
    };
    runOnUISync(badFn, () => {
      'worklet';
      throw new Error();
    });

    expect(errorData?.stack).toInclude('at [UI]:');
  });

  test('scheduleOnUI has good stack trace added', async () => {
    const badFn = (callback: () => void) => {
      'worklet';
      callback();
    };
    scheduleOnUI(badFn, function functionNameA() {
      'worklet';
      throw new Error();
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude('at [UI]:');
    expect(errorData?.stack).toInclude('at [UI]: functionNameA');
  });

  test('scheduleOnRuntime has good stack trace added', async () => {
    const badFn = (callback: () => void) => {
      'worklet';
      callback();
    };

    scheduleOnRuntime(testRuntime, badFn, function functionNameB() {
      'worklet';
      throw new Error();
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude(`at [${testRuntime.name}]:`);
    expect(errorData?.stack).toInclude(
      `at [${testRuntime.name}]: functionNameB`
    );
  });

  test('runOnUISync has good stack trace added', async () => {
    const badFn = (callback: () => void) => {
      'worklet';
      callback();
    };

    runOnUISync(badFn, function functionNameC() {
      'worklet';
      throw new Error();
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude('at [UI]:');
    expect(errorData?.stack).toInclude('at [UI]: functionNameC');
  });

  test('runOnRuntimeSync has good stack trace added', async () => {
    const badFn = (callback: () => void) => {
      'worklet';
      callback();
    };

    runOnRuntimeSync(testRuntime, badFn, function functionNameD() {
      'worklet';
      throw new Error();
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude(`at [${testRuntime.name}]:`);
    expect(errorData?.stack).toInclude(
      `at [${testRuntime.name}]: functionNameD`
    );
  });

  test('batched scheduleOnUI: throw in middle job does not break siblings, each job has its own stack', async () => {
    const notifyJob1Ran = () => notify('job1Ran');
    const notifyJob3Ran = () => notify('job3Ran');

    scheduleOnUI(function functionNameJob1() {
      'worklet';
      scheduleOnMain(notifyJob1Ran);
    });

    scheduleOnUI(function functionNameJob2() {
      'worklet';
      throw new Error();
    });

    scheduleOnUI(function functionNameJob3() {
      'worklet';
      scheduleOnMain(notifyJob3Ran);
    });

    await waitForNotification('errorReported');
    await waitForNotification('job1Ran');
    await waitForNotification('job3Ran');

    expect(errorData?.stack).toInclude('at [UI]: functionNameJob2');
    expect(errorData?.stack).not.toInclude('at [UI]: functionNameJob1');
    expect(errorData?.stack).not.toInclude('at [UI]: functionNameJob3');
  });
});

describe('Error traces from the Main Runtime', () => {
  let errorData: Error | null = null;
  let caughtStack = '';

  const [testRuntime] = getWorkletRuntimesFromPool(1);

  beforeEach(() => {
    caughtStack = '';
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    globalThis.__reportFatalRemoteError = (a: Error, _: boolean) => {
      errorData = a;
      notify('errorReported');
    };
  });

  afterEach(() => {
    globalThis.__reportFatalRemoteError = originalReportFatalRemoteError;
  });

  function functionNameMain() {
    throw new Error();
  }

  const reportCaughtStack = (stack: string) => {
    caughtStack = stack;
    notify('stackCaught');
  };

  test('scheduleOnMain from UI has good stack trace added', async () => {
    scheduleOnUI(function functionNameUICaller() {
      'worklet';
      scheduleOnMain(functionNameMain);
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude('at [Main]: functionNameMain');
    expect(errorData?.stack).toInclude('functionNameUICaller');
  });

  test('scheduleOnMain from a Worker Runtime has good stack trace added', async () => {
    scheduleOnRuntime(testRuntime, function functionNameWorkerCaller() {
      'worklet';
      scheduleOnMain(functionNameMain);
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude('at [Main]: functionNameMain');
    expect(errorData?.stack).toInclude('functionNameWorkerCaller');
  });

  test('runOnMainSync rethrows with the Main Runtime stack and the caller stack', async () => {
    scheduleOnUI(function functionNameSyncCaller() {
      'worklet';
      try {
        runOnMainSync(functionNameMain);
      } catch (error) {
        scheduleOnMain(reportCaughtStack, (error as Error).stack ?? '');
      }
    });

    await waitForNotification('stackCaught');
    expect(caughtStack).toInclude('at [Main]: functionNameMain');
    expect(caughtStack).toInclude('functionNameSyncCaller');
  });

  test('uncaught runOnMainSync error keeps Main Runtime frames and labels UI frames', async () => {
    scheduleOnUI(function functionNameUncaughtCaller() {
      'worklet';
      runOnMainSync(functionNameMain);
    });

    await waitForNotification('errorReported');
    expect(errorData?.stack).toInclude('at [Main]: functionNameMain');
    expect(errorData?.stack).toInclude('at [UI]: functionNameUncaughtCaller');
    expect(errorData?.stack).not.toInclude('[UI]: [Main]');
  });
});
