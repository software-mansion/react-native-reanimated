import {
  getCurrentThreadId,
  runOnMainSync,
  runOnUISync,
  scheduleOnMain,
  scheduleOnRuntime,
  scheduleOnUI,
} from 'react-native-worklets';

import {
  beforeEach,
  describe,
  expect,
  getWorkletRuntimesFromPool,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

describe('runOnMainSync', () => {
  const PASS_NOTIFICATION = 'PASS';
  const FAIL_NOTIFICATION = 'FAIL';
  let value: number | string | undefined;
  let errorMessage = '';
  let counter = 0;
  let callerThreadId = '';
  let mainThreadId = '';

  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  const callbackPass = (result: number | string, threadId: string) => {
    value = result;
    callerThreadId = threadId;
    notify(PASS_NOTIFICATION);
  };

  const callbackFail = (message: string, threadId: string) => {
    errorMessage = message;
    callerThreadId = threadId;
    notify(FAIL_NOTIFICATION);
  };

  const add = (a: number, b: number) => {
    mainThreadId = getCurrentThreadId();
    return a + b;
  };

  const getRuntimeKind = () => {
    mainThreadId = getCurrentThreadId();
    return globalThis.__RUNTIME_KIND;
  };

  const makeObject = () => {
    mainThreadId = getCurrentThreadId();
    return { a: 1, b: [2, 3], c: { d: 'e' } };
  };

  const increment = () => {
    mainThreadId = getCurrentThreadId();
    return ++counter;
  };

  const throwError = () => {
    mainThreadId = getCurrentThreadId();
    throw new Error('Error thrown on the Main Runtime');
  };

  const workletSources = [
    {
      name: 'UI',
      scheduleOnTarget: scheduleOnUI,
    },
    {
      name: 'Worker',
      scheduleOnTarget: (
        fn: (...args: unknown[]) => void,
        ...args: unknown[]
      ) => scheduleOnRuntime(workletRuntime, fn, ...args),
    },
  ];

  beforeEach(() => {
    value = undefined;
    errorMessage = '';
    counter = 0;
    callerThreadId = '';
    mainThreadId = '';
  });

  test('calls the function directly on the Main Runtime', () => {
    expect(runOnMainSync(add, 20, 22)).toBe(42);
    expect(mainThreadId).toBe(getCurrentThreadId());
  });

  workletSources.forEach(({ name, scheduleOnTarget }) => {
    test(`returns the result of a remote function from ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        scheduleOnMain(
          callbackPass,
          runOnMainSync(add, 20, 22),
          getCurrentThreadId()
        );
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(value).toBe(42);
      expect(mainThreadId).toBe(callerThreadId);
    });

    test(`runs a remote function on the Main Runtime from ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        scheduleOnMain(
          callbackPass,
          runOnMainSync(getRuntimeKind),
          getCurrentThreadId()
        );
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(value).toBe(1);
      expect(mainThreadId).toBe(callerThreadId);
    });

    test(`runs a worklet on the Main Runtime from ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        const [runtimeKind, threadId] = runOnMainSync(() => {
          'worklet';
          return [globalThis.__RUNTIME_KIND, getCurrentThreadId()];
        });
        scheduleOnMain(
          callbackPass,
          runtimeKind,
          threadId === getCurrentThreadId() ? 'same' : 'different'
        );
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(value).toBe(1);
      expect(callerThreadId).toBe('same');
    });

    test(`returns an object from ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        scheduleOnMain(
          callbackPass,
          JSON.stringify(runOnMainSync(makeObject)),
          getCurrentThreadId()
        );
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(mainThreadId).toBe(callerThreadId);
      expect(value).toBe(JSON.stringify(makeObject()));
    });

    test(`sees Main Runtime state synchronously from ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        const first = runOnMainSync(increment);
        const second = runOnMainSync(increment);
        scheduleOnMain(
          callbackPass,
          JSON.stringify([first, second]),
          getCurrentThreadId()
        );
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(value).toBe(JSON.stringify([1, 2]));
      expect(mainThreadId).toBe(callerThreadId);
    });

    test(`rethrows an error from the Main Runtime on ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        try {
          runOnMainSync(throwError);
        } catch (error) {
          scheduleOnMain(
            callbackFail,
            (error as Error).message,
            getCurrentThreadId()
          );
        }
      });

      await waitForNotification(FAIL_NOTIFICATION);
      expect(errorMessage).toInclude('Error thrown on the Main Runtime');
      expect(mainThreadId).toBe(callerThreadId);
    });

    test(`rethrows an Error instance from the Main Runtime on ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        try {
          runOnMainSync(throwError);
        } catch (error) {
          scheduleOnMain(
            callbackFail,
            error instanceof Error ? error.message : 'not an Error instance',
            getCurrentThreadId()
          );
        }
      });

      await waitForNotification(FAIL_NOTIFICATION);
      expect(errorMessage).toInclude('Error thrown on the Main Runtime');
    });

    test(`throws when a locally defined function is passed on ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        try {
          runOnMainSync(() => 42);
        } catch (error) {
          scheduleOnMain(
            callbackFail,
            (error as Error).message,
            getCurrentThreadId()
          );
        }
      });

      await waitForNotification(FAIL_NOTIFICATION);
      expect(errorMessage).toInclude(
        'Locally defined function passed to runOnMainSync'
      );
    });
  });

  test('runs on the Main Runtime from runOnUISync without a deadlock', () => {
    const result = runOnUISync(() => {
      'worklet';
      return runOnMainSync(add, 20, 22);
    });

    expect(result).toBe(42);
    expect(mainThreadId).toBe(getCurrentThreadId());
  });
});
