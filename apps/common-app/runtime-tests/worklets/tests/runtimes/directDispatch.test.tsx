import {
  runOnRuntimeAsync,
  runOnRuntimeAsyncWithId,
  runOnRuntimeSync,
  runOnRuntimeSyncWithId,
  runOnUISync,
  scheduleOnRN,
  scheduleOnRuntime,
  scheduleOnRuntimeWithId,
} from 'react-native-worklets';

import {
  describe,
  expect,
  getWorkletRuntimesFromPool,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

describe('direct C++ unpack and zero-wrapper dispatch', () => {
  const [workletRuntime] = getWorkletRuntimesFromPool(1);

  test('closure-free and closure-capturing worklets with nested worklet closure', () => {
    const closureFree = runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      return 123;
    });
    expect(closureFree).toBe(123);

    const base = 10;
    const inner = (x: number) => {
      'worklet';
      return x * 2;
    };
    const nested = runOnRuntimeSync(workletRuntime, () => {
      'worklet';
      return base + inner(7);
    });
    expect(nested).toBe(24);
  });

  test('0-arg and multi-arg sync calls on UI and Worker runtimes', () => {
    expect(
      runOnUISync(() => {
        'worklet';
        return 7;
      })
    ).toBe(7);

    expect(
      runOnUISync(
        (a: number, b: number, c: string) => {
          'worklet';
          return `${c}:${a + b}`;
        },
        3,
        4,
        'sum'
      )
    ).toBe('sum:7');

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return 9;
      })
    ).toBe(9);

    expect(
      runOnRuntimeSync(
        workletRuntime,
        (a: number, b: number) => {
          'worklet';
          return a * b;
        },
        6,
        7
      )
    ).toBe(42);

    expect(
      runOnRuntimeSyncWithId(workletRuntime.runtimeId, () => {
        'worklet';
        return 11;
      })
    ).toBe(11);

    expect(
      runOnRuntimeSyncWithId(
        workletRuntime.runtimeId,
        (a: number, b: number) => {
          'worklet';
          return a - b;
        },
        20,
        5
      )
    ).toBe(15);
  });

  test('primitive and object return values from sync calls', () => {
    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return undefined;
      })
    ).toBeUndefined();

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return null;
      })
    ).toBeNull();

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return true;
      })
    ).toBe(true);

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return false;
      })
    ).toBe(false);

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return 3.5;
      })
    ).toBe(3.5);

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return 'hello';
      })
    ).toBe('hello');

    expect(
      runOnRuntimeSync(workletRuntime, () => {
        'worklet';
        return { a: 1, b: [2, 3] };
      })
    ).toEqual({ a: 1, b: [2, 3] });
  });

  test('0-arg and multi-arg async calls on Worker runtime', async () => {
    const zeroArg = await runOnRuntimeAsync(workletRuntime, () => {
      'worklet';
      return 100;
    });
    expect(zeroArg).toBe(100);

    const multiArg = await runOnRuntimeAsync(
      workletRuntime,
      (a: number, b: number) => {
        'worklet';
        return { total: a + b };
      },
      12,
      30
    );
    expect(multiArg).toEqual({ total: 42 });

    const zeroArgById = await runOnRuntimeAsyncWithId(
      workletRuntime.runtimeId,
      () => {
        'worklet';
        return true;
      }
    );
    expect(zeroArgById).toBe(true);

    const multiArgById = await runOnRuntimeAsyncWithId(
      workletRuntime.runtimeId,
      (prefix: string, n: number) => {
        'worklet';
        return `${prefix}-${n}`;
      },
      'id',
      5
    );
    expect(multiArgById).toBe('id-5');
  });

  test('0-arg and multi-arg scheduled calls on Worker runtime', async () => {
    const ZERO_ARG_DONE = 'DIRECT_DISPATCH_ZERO_ARG_DONE';
    const MULTI_ARG_DONE = 'DIRECT_DISPATCH_MULTI_ARG_DONE';
    let observed = 0;

    const record = (val: number, tag: string) => {
      observed = val;
      notify(tag);
    };

    scheduleOnRuntime(workletRuntime, () => {
      'worklet';
      scheduleOnRN(record, 55, ZERO_ARG_DONE);
    });
    await waitForNotification(ZERO_ARG_DONE);
    expect(observed).toBe(55);

    scheduleOnRuntimeWithId(
      workletRuntime.runtimeId,
      (a: number, b: number) => {
        'worklet';
        scheduleOnRN(record, a + b, MULTI_ARG_DONE);
      },
      25,
      17
    );
    await waitForNotification(MULTI_ARG_DONE);
    expect(observed).toBe(42);
  });

  test('throwing worklets reject async calls', async () => {
    let caughtZeroArg = '';
    try {
      await runOnRuntimeAsync(workletRuntime, () => {
        'worklet';
        throw new Error('async zero-arg boom');
      });
    } catch (error) {
      caughtZeroArg = error instanceof Error ? error.message : String(error);
    }
    expect(caughtZeroArg.includes('async zero-arg boom')).toBe(true);

    let caughtMultiArg = '';
    try {
      await runOnRuntimeAsyncWithId(
        workletRuntime.runtimeId,
        (msg: string) => {
          'worklet';
          throw new Error(msg);
        },
        'async multi-arg boom'
      );
    } catch (error) {
      caughtMultiArg = error instanceof Error ? error.message : String(error);
    }
    expect(caughtMultiArg.includes('async multi-arg boom')).toBe(true);
  });

  if (!__DEV__) {
    test('throwing worklets propagate on sync calls in Release', () => {
      let caught = '';
      try {
        runOnUISync((msg: string) => {
          'worklet';
          throw new Error(msg);
        }, 'sync ui boom');
      } catch (error) {
        caught = error instanceof Error ? error.message : String(error);
      }
      expect(caught.includes('sync ui boom')).toBe(true);
    });
  }
});
