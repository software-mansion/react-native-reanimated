import {
  runOnRuntimeSync,
  scheduleOnRN,
  scheduleOnRuntime,
} from 'react-native-worklets';

import {
  describe,
  expect,
  getWorkletRuntimesFromPool,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

const DESERIALIZATION_ERROR =
  'error thrown while a scheduled worklet is deserialized';
const ALIVE_NOTIFICATION = 'RUNTIME_ALIVE_AFTER_DESERIALIZATION_ERROR';

type ValueUnpackerGlobal = {
  __valueUnpacker: (...args: unknown[]) => unknown;
};

describe('errors thrown while a scheduled worklet is deserialized', () => {
  const [workletRuntime] = getWorkletRuntimesFromPool(1);
  const debugTest = __DEV__ ? test : test.skip;

  const onAlive = () => {
    notify(ALIVE_NOTIFICATION);
  };

  debugTest(
    'reports the error on a Worker Runtime and keeps it alive',
    async () => {
      runOnRuntimeSync(
        workletRuntime,
        (message: string) => {
          'worklet';
          const runtimeGlobal = globalThis as unknown as ValueUnpackerGlobal;
          const originalValueUnpacker = runtimeGlobal.__valueUnpacker;
          runtimeGlobal.__valueUnpacker = () => {
            runtimeGlobal.__valueUnpacker = originalValueUnpacker;
            throw new Error(message);
          };
        },
        DESERIALIZATION_ERROR
      );

      await expect(() => {
        scheduleOnRuntime(workletRuntime, () => {
          'worklet';
          throw new Error('the worklet must not run');
        });
      }).toThrow(DESERIALIZATION_ERROR);

      scheduleOnRuntime(workletRuntime, () => {
        'worklet';
        scheduleOnRN(onAlive);
      });
      await waitForNotification(ALIVE_NOTIFICATION);
    }
  );
});
