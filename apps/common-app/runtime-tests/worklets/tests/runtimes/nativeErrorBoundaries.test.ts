import {
  abortWorkletRuntime,
  createShareable,
  createWorkletRuntime,
  registerCustomSerializable,
  runOnRuntimeSync,
  runOnUISync,
} from 'react-native-worklets';

import {
  describe,
  expect,
  getWorkletRuntimesFromPool,
  test,
} from '../../../ReJest/RuntimeTestsApi';

const HOST_DECORATOR_ERROR = 'host decorator throws on purpose';
const UNPACKER_ERROR = 'value unpacker throws while a serializer is loaded';
const MODULE_UPDATE_ERROR = 'module update throws on purpose';
const RUN_ID = Date.now();
const FAILING_UPDATE_RUNTIME = `runtime that fails a module update ${RUN_ID}`;
const FAILING_NEW_RUNTIME = `new runtime that fails a module update ${RUN_ID}`;

type ValueUnpackerGlobal = {
  __valueUnpacker: (...args: unknown[]) => unknown;
};

type ModuleUpdateProxy = {
  propagateModuleUpdate: (code: string, sourceUrl: string) => void;
};

class UnloadableCarrier {
  constructor(public payload: number) {}
}

class LoadableCarrier {
  constructor(public payload: number) {}
}

function propagateModuleUpdate(code: string, sourceUrl: string) {
  (
    globalThis.__workletsModuleProxy as unknown as ModuleUpdateProxy
  ).propagateModuleUpdate(code, sourceUrl);
}

function moduleUpdateThrowingOn(runtimeNames: string[], marker: string) {
  return `globalThis.${marker} = true;
if (${JSON.stringify(runtimeNames)}.includes(globalThis.__RUNTIME_NAME)) {
  throw new Error(${JSON.stringify(MODULE_UPDATE_ERROR)});
}`;
}

describe('native errors of Worklet Runtimes reach the caller', () => {
  const [workletRuntime] = getWorkletRuntimesFromPool(1);
  const debugTest = __DEV__ ? test : test.skip;

  test('throws when a synchronous host decorator throws', () => {
    expect(() => {
      createShareable(workletRuntime.runtimeId, 0, {
        initSynchronously: true,
        hostDecorator: () => {
          'worklet';
          throw new Error(HOST_DECORATOR_ERROR);
        },
      });
    }).toThrowSynchronously(HOST_DECORATOR_ERROR);
  });

  test('keeps the type IDs of a runtime that cannot load a custom serializable', () => {
    const brokenRuntime = createWorkletRuntime({
      name: `runtime that cannot load a custom serializable ${RUN_ID}`,
      abortable: true,
    });
    runOnRuntimeSync(
      brokenRuntime,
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

    expect(() => {
      registerCustomSerializable({
        name: `serializable that cannot be loaded ${RUN_ID}`,
        determine: (value: object): value is UnloadableCarrier => {
          'worklet';
          return value instanceof UnloadableCarrier;
        },
        pack: (value: UnloadableCarrier) => {
          'worklet';
          return { payload: value.payload };
        },
        unpack: (value: { payload: number }) => {
          'worklet';
          return value as UnloadableCarrier;
        },
      });
    }).toThrowSynchronously(UNPACKER_ERROR);

    registerCustomSerializable({
      name: `serializable registered after a failed one ${RUN_ID}`,
      determine: (value: object): value is LoadableCarrier => {
        'worklet';
        return value instanceof LoadableCarrier;
      },
      pack: (value: LoadableCarrier) => {
        'worklet';
        return { payload: value.payload };
      },
      unpack: (value: { payload: number }) => {
        'worklet';
        return { unpackedPayload: value.payload } as unknown as LoadableCarrier;
      },
    });
    const carrier = new LoadableCarrier(7);
    const unpacked = runOnRuntimeSync(brokenRuntime, () => {
      'worklet';
      return (carrier as unknown as { unpackedPayload: number })
        .unpackedPayload;
    });
    abortWorkletRuntime(brokenRuntime.runtimeId);

    expect(unpacked).toBe(7);
  });

  debugTest(
    'applies a module update on the other runtimes when one runtime throws',
    () => {
      const failingRuntime = createWorkletRuntime({
        name: FAILING_UPDATE_RUNTIME,
      });
      const laterRuntime = createWorkletRuntime({
        name: `runtime created after the failing one ${RUN_ID}`,
      });

      expect(() => {
        propagateModuleUpdate(
          moduleUpdateThrowingOn(
            [FAILING_UPDATE_RUNTIME],
            '__failingModuleUpdateApplied'
          ),
          'native-error-boundaries-update.js'
        );
      }).toThrowSynchronously(MODULE_UPDATE_ERROR);

      const appliedOnUI = runOnUISync(() => {
        'worklet';
        return (
          (globalThis as Record<string, unknown>)
            .__failingModuleUpdateApplied === true
        );
      });
      const appliedOnPoolRuntime = runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return (
          (globalThis as Record<string, unknown>)
            .__failingModuleUpdateApplied === true
        );
      });
      const appliedOnLaterRuntime = runOnRuntimeSync(laterRuntime, () => {
        'worklet';
        return (
          (globalThis as Record<string, unknown>)
            .__failingModuleUpdateApplied === true
        );
      });
      expect(appliedOnUI).toBe(true);
      expect(appliedOnPoolRuntime).toBe(true);
      expect(appliedOnLaterRuntime).toBe(true);
      expect(failingRuntime.name).toBe(FAILING_UPDATE_RUNTIME);
    }
  );

  debugTest(
    'throws when a new runtime fails to apply a saved module update',
    () => {
      propagateModuleUpdate(
        moduleUpdateThrowingOn(
          [FAILING_NEW_RUNTIME],
          '__savedModuleUpdateApplied'
        ),
        'native-error-boundaries-saved-update.js'
      );

      expect(() => {
        createWorkletRuntime({ name: FAILING_NEW_RUNTIME });
      }).toThrowSynchronously(MODULE_UPDATE_ERROR);
    }
  );
});
