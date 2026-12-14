import type { WorkletRuntime } from 'react-native-worklets';
import {
  registerCustomSerializable,
  runOnRuntimeSync,
  runOnRuntimeSyncWithId,
  runOnUISync,
} from 'react-native-worklets';

import {
  describe,
  expect,
  getWorkletRuntimesFromPool,
  test,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';

const UNPACK_ERROR_MESSAGE = 'unpacking this value throws on purpose';
const BODY_ERROR_MESSAGE = 'worklet body failure';

type ErrorProbe = {
  caught: boolean;
  isError: boolean;
  hasMainErrorPrototype: boolean;
  message: string;
};

describe('synchronous calls rethrow errors as objects of the calling runtime', () => {
  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  test('runOnRuntimeSync, the worklet cannot be unpacked on the Worker Runtime', () => {
    const error = catchError(() =>
      runOnRuntimeSync(
        workletRuntime,
        (value: unknown) => {
          'worklet';
          return typeof value;
        },
        createUnpackableValue()
      )
    );

    expectErrorOfMainRuntime(probeError(error), UNPACK_ERROR_MESSAGE);
  });

  test('runOnRuntimeSyncWithId, the worklet cannot be unpacked on the Worker Runtime', () => {
    const error = catchError(() =>
      runOnRuntimeSyncWithId(
        workletRuntime.runtimeId,
        (value: unknown) => {
          'worklet';
          return typeof value;
        },
        createUnpackableValue()
      )
    );

    expectErrorOfMainRuntime(probeError(error), UNPACK_ERROR_MESSAGE);
  });

  test('runOnUISync, the worklet cannot be unpacked on the UI Runtime', () => {
    const error = catchError(() =>
      runOnUISync((value: unknown) => {
        'worklet';
        return typeof value;
      }, createUnpackableValue())
    );

    expectErrorOfMainRuntime(probeError(error), UNPACK_ERROR_MESSAGE);
  });

  if (!__DEV__) {
    test('runOnRuntimeSync, the worklet throws on the Worker Runtime', () => {
      const error = catchError(() =>
        runOnRuntimeSync(workletRuntime, () => {
          'worklet';
          throw new Error(BODY_ERROR_MESSAGE);
        })
      );

      expectErrorOfMainRuntime(probeError(error), BODY_ERROR_MESSAGE);
    });
  }

  test('runOnRuntimeSync, the error stays readable after garbage collection', async () => {
    const error = catchError(() =>
      runOnRuntimeSync(
        workletRuntime,
        (value: unknown) => {
          'worklet';
          return typeof value;
        },
        createUnpackableValue()
      )
    );

    await collectGarbage(workletRuntime);

    expectErrorOfMainRuntime(probeError(error), UNPACK_ERROR_MESSAGE);
  });
});

class UnpackableValue {
  constructor(public payload: number) {}
}

let isUnpackableValueRegistered = false;

function createUnpackableValue() {
  if (!isUnpackableValueRegistered) {
    registerCustomSerializable({
      name: 'syncCallCrossRuntimeError unpackable value',
      determine: (value: object): value is UnpackableValue => {
        'worklet';
        return value instanceof UnpackableValue;
      },
      pack: (value: UnpackableValue) => {
        'worklet';
        return { payload: value.payload };
      },
      unpack: (): UnpackableValue => {
        'worklet';
        throw new Error(UNPACK_ERROR_MESSAGE);
      },
    });
    isUnpackableValueRegistered = true;
  }
  return new UnpackableValue(1);
}

function catchError(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  return undefined;
}

async function collectGarbage(workletRuntime: WorkletRuntime) {
  for (let round = 0; round < 5; round++) {
    allocateGarbage();
    runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      const garbage: number[][] = [];
      for (let i = 0; i < 2000; i++) {
        garbage.push(new Array<number>(1000).fill(i));
      }
      (globalThis as { gc?: () => void }).gc?.();
      return garbage.length;
    });
    await waitForFrames(5);
  }
}

function allocateGarbage() {
  const garbage: number[][] = [];
  for (let i = 0; i < 2000; i++) {
    garbage.push(new Array<number>(1000).fill(i));
  }
  (globalThis as { gc?: () => void }).gc?.();
  return garbage.length;
}

function probeError(error: unknown): ErrorProbe {
  return {
    caught: error !== undefined,
    isError: error instanceof Error,
    hasMainErrorPrototype:
      typeof error === 'object' &&
      error !== null &&
      Object.getPrototypeOf(error) === Error.prototype,
    message: String((error as { message?: unknown } | undefined)?.message),
  };
}

function expectErrorOfMainRuntime(probe: ErrorProbe, expectedMessage: string) {
  console.log(`[syncCallCrossRuntimeError] ${JSON.stringify(probe)}`);
  expect(probe.caught).toBe(true);
  expect(probe.isError).toBe(true);
  expect(probe.hasMainErrorPrototype).toBe(true);
  expect(probe.message.includes(expectedMessage)).toBe(true);
}
