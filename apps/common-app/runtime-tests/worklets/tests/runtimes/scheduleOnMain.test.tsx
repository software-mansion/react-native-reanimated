import {
  scheduleOnRuntime,
  scheduleOnMain,
  scheduleOnUI,
} from 'react-native-worklets';

import {
  describe,
  expect,
  getWorkletRuntimesFromPool,
  notify,
  test,
  waitForNotification,
  beforeEach,
} from '../../../ReJest/RuntimeTestsApi';

describe('scheduleOnMain', () => {
  const PASS_NOTIFICATION = 'PASS';
  let value = 0;
  const FAIL_NOTIFICATION = 'FAIL';
  let errorMessage = '';

  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  const callbackPass = (num: number) => {
    value = num;
    notify(PASS_NOTIFICATION);
  };

  const callbackFail = (message: string) => {
    errorMessage = message;
    notify(FAIL_NOTIFICATION);
  };

  const mainSource = {
    name: 'Main',
    scheduleOnTarget: (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
      fn(...args),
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

  const allSources = [mainSource, ...workletSources];

  beforeEach(() => {
    value = 0;
    errorMessage = '';
  });

  allSources.forEach(({ name, scheduleOnTarget }) => {
    test(`schedules remoteFunction from ${name} Runtime to Main Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        scheduleOnMain(callbackPass, 42);
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(value).toBe(42);
    });
  });

  allSources.forEach(({ name, scheduleOnTarget }) =>
    test(`schedules hostFunction from ${name} Runtime to Main Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        const hostFunction = globalThis.__workletsModuleProxy
          .createSerializableBoolean as (value: boolean) => void;
        scheduleOnMain(hostFunction, true);
        scheduleOnMain(callbackPass, 42);
      });

      await waitForNotification(PASS_NOTIFICATION);
      expect(value).toBe(42);
    })
  );

  test('schedules locally defined function from Main Runtime to Main Runtime without errors', async () => {
    scheduleOnMain(() => {
      scheduleOnMain(() => callbackPass(42));
    });

    await waitForNotification(PASS_NOTIFICATION);
    expect(value).toBe(42);
  });

  workletSources.forEach(({ name, scheduleOnTarget }) =>
    test(`throws actionable error when a locally defined anonymous function is passed to scheduleOnMain on ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        try {
          scheduleOnMain(() => {});
        } catch (error) {
          scheduleOnMain(callbackFail, (error as Error).message);
        }
      });

      await waitForNotification(FAIL_NOTIFICATION);
      expect(errorMessage).toInclude(
        'Locally defined function passed to scheduleOnMain'
      );
    })
  );

  workletSources.forEach(({ name, scheduleOnTarget }) =>
    test(`throws actionable error when a locally defined named function is passed to scheduleOnMain on ${name} Runtime`, async () => {
      scheduleOnTarget(() => {
        'worklet';
        try {
          scheduleOnMain(function fooFunction() {});
        } catch (error) {
          scheduleOnMain(callbackFail, (error as Error).message);
        }
      });

      await waitForNotification(FAIL_NOTIFICATION);
      expect(errorMessage).toInclude(
        'Locally defined function passed to scheduleOnMain'
      );
      expect(errorMessage).toInclude('fooFunction');
    })
  );
});
