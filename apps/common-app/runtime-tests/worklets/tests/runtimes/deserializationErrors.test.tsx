import type { WorkletRuntime } from 'react-native-worklets';
import {
  registerCustomSerializable,
  runOnRuntimeSync,
  runOnUISync,
  scheduleOnRN,
  scheduleOnRuntime,
  scheduleOnUI,
} from 'react-native-worklets';

import {
  describe,
  expect,
  useWorkletRuntimes,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

const UNPACKER_ERROR = 'error thrown while a scheduled worklet is unpacked';
const UNKNOWN_MODULE_ID = 65000;
const UNKNOWN_MODULE_ERROR = `Requiring unknown module "${UNKNOWN_MODULE_ID}".`;
const ALIVE_NOTIFICATION = 'RUNTIME_ALIVE_AFTER_DESERIALIZATION_ERROR';
const NEXT_UI_JOB_NOTIFICATION = 'NEXT_UI_JOB_RAN_AFTER_DESERIALIZATION_ERROR';
const CUSTOM_UNPACK_ERROR = 'custom serializable unpack throws on purpose';
const THROWING_NAME_ERROR = 'error with throwing name getter';

class ThrowingUnpackCarrier {
  constructor(public payload: number) {}
}

type ValueUnpackerGlobal = {
  __valueUnpacker: (...args: unknown[]) => unknown;
};

describe('errors thrown while a scheduled worklet is deserialized', () => {
  let workletRuntime!: WorkletRuntime;
  useWorkletRuntimes(1, (runtimes) => {
    [workletRuntime] = runtimes;
  });
  const debugTest = __DEV__ ? test : test.skip;
  const bundleModeDebugTest =
    __DEV__ && globalThis._WORKLETS_BUNDLE_MODE_ENABLED ? test : test.skip;

  const onAlive = () => {
    notify(ALIVE_NOTIFICATION);
  };

  const expectRuntimeAlive = async () => {
    scheduleOnRuntime(workletRuntime, () => {
      'worklet';
      scheduleOnRN(onAlive);
    });
    await waitForNotification(ALIVE_NOTIFICATION);
  };

  debugTest(
    'reports an error thrown by the value unpacker on a Worker Runtime',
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
        UNPACKER_ERROR
      );

      await expect(() => {
        scheduleOnRuntime(workletRuntime, () => {
          'worklet';
          throw new Error('the worklet must not run');
        });
      }).toThrow(UNPACKER_ERROR);

      await expectRuntimeAlive();
    }
  );

  debugTest(
    'reports a custom serializable whose unpack throws on a Worker Runtime',
    async () => {
      registerCustomSerializable({
        name: 'throwing unpack carrier',
        determine: (value: object): value is ThrowingUnpackCarrier => {
          'worklet';
          return value instanceof ThrowingUnpackCarrier;
        },
        pack: (value: ThrowingUnpackCarrier) => {
          'worklet';
          return { payload: value.payload };
        },
        unpack: (): ThrowingUnpackCarrier => {
          'worklet';
          throw new Error(CUSTOM_UNPACK_ERROR);
        },
      });
      const carrier = new ThrowingUnpackCarrier(1);

      await expect(() => {
        scheduleOnRuntime(workletRuntime, () => {
          'worklet';
          throw new Error(`the worklet must not run: ${carrier.payload}`);
        });
      }).toThrow(CUSTOM_UNPACK_ERROR);

      await expectRuntimeAlive();
    }
  );

  debugTest(
    'runs the next job of a UI Runtime batch after a job fails to unpack',
    async () => {
      const onNextJob = () => {
        notify(NEXT_UI_JOB_NOTIFICATION);
      };

      await expect(() => {
        runOnUISync((message: string) => {
          'worklet';
          const runtimeGlobal = globalThis as unknown as ValueUnpackerGlobal;
          const originalValueUnpacker = runtimeGlobal.__valueUnpacker;
          runtimeGlobal.__valueUnpacker = () => {
            runtimeGlobal.__valueUnpacker = originalValueUnpacker;
            throw new Error(message);
          };
        }, UNPACKER_ERROR);
        scheduleOnUI(() => {
          'worklet';
          throw new Error('the worklet must not run');
        });
        scheduleOnUI(() => {
          'worklet';
          scheduleOnRN(onNextJob);
        });
      }).toThrow(UNPACKER_ERROR);

      await waitForNotification(NEXT_UI_JOB_NOTIFICATION);
    }
  );

  bundleModeDebugTest(
    'reports an import that cannot be resolved on a Worker Runtime',
    async () => {
      const unresolvableImport = Object.assign(() => undefined, {
        __bundleData: { source: UNKNOWN_MODULE_ID, imported: 'default' },
      });

      await expect(() => {
        scheduleOnRuntime(workletRuntime, () => {
          'worklet';
          unresolvableImport();
          throw new Error('the worklet must not run');
        });
      }).toThrow(UNKNOWN_MODULE_ERROR);

      await expectRuntimeAlive();
    }
  );

  debugTest(
    'reports an error whose name getter throws without crashing the Worker Runtime',
    async () => {
      await expect(() => {
        scheduleOnRuntime(workletRuntime, () => {
          'worklet';
          const error = new Error(THROWING_NAME_ERROR);
          Object.defineProperty(error, 'name', {
            get() {
              throw new Error('name getter failed');
            },
          });
          throw error;
        });
      }).toThrow(THROWING_NAME_ERROR);

      await expectRuntimeAlive();
    }
  );
});
