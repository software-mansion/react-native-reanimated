import {
  abortWorkletRuntime,
  createSynchronizable,
  createWorkletRuntime,
  registerCustomSerializable,
  runOnRuntimeAsync,
  runOnRuntimeAsyncWithId,
  runOnRuntimeSync,
  runOnRuntimeSyncWithId,
  runOnUI,
  scheduleOnRN,
  scheduleOnRuntime,
  scheduleOnRuntimeWithId,
  UIRuntimeId,
} from 'react-native-worklets';

import {
  describe,
  expect,
  expectEventually,
  notify,
  test,
  wait,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

const STARTED_NOTIFICATION = 'STARTED_NOTIFICATION';
const ABORTED_MESSAGE =
  '[Worklets] The Worklet Runtime was aborted or destroyed before the worklet finished.';

const bundleModeTest = globalThis._WORKLETS_BUNDLE_MODE_ENABLED
  ? test
  : test.skip;

const ABORTED_NOTIFICATION = 'ABORTED_NOTIFICATION';
const ORDER_NOTIFICATION = 'ORDER_NOTIFICATION';

const onAborted = () => {
  notify(ABORTED_NOTIFICATION);
};

const onStarted = () => {
  notify(STARTED_NOTIFICATION);
};

const FINISHED_NOTIFICATION = 'FINISHED_NOTIFICATION';

const onFinished = () => {
  notify(FINISHED_NOTIFICATION);
};

describe.skip('abortWorkletRuntime', () => {
  test('lets the running job finish and drops the jobs that are still pending', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-pending',
      abortable: true,
    });
    const release = createSynchronizable(false);
    const finished = createSynchronizable(false);
    const pendingRan = createSynchronizable(false);
    scheduleOnRuntime(runtime, () => {
      'worklet';
      scheduleOnRN(onStarted);
      while (!release.getBlocking()) {
        // Wait until the test releases the job.
      }
      finished.setBlocking(true);
      scheduleOnRN(onFinished);
    });
    scheduleOnRuntime(runtime, () => {
      'worklet';
      pendingRan.setBlocking(true);
    });
    // Act
    try {
      await waitForNotification(STARTED_NOTIFICATION);
      abortWorkletRuntime(runtime.runtimeId);
    } finally {
      release.setBlocking(true);
    }
    await waitForNotification(FINISHED_NOTIFICATION);
    await wait(200);

    // Assert
    expect(finished.getBlocking()).toBe(true);
    expect(pendingRan.getBlocking()).toBe(false);
  });

  test('lets the running job schedule work on its own aborted runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-reschedule',
      abortable: true,
    });
    const release = createSynchronizable(false);
    const finished = createSynchronizable(false);
    const rescheduledRan = createSynchronizable(false);
    scheduleOnRuntime(runtime, () => {
      'worklet';
      scheduleOnRN(onStarted);
      while (!release.getBlocking()) {
        // Wait until the test releases the job.
      }
      scheduleOnRuntime(runtime, () => {
        'worklet';
        rescheduledRan.setBlocking(true);
      });
      finished.setBlocking(true);
      scheduleOnRN(onFinished);
    });

    // Act
    try {
      await waitForNotification(STARTED_NOTIFICATION);
      abortWorkletRuntime(runtime.runtimeId);
    } finally {
      release.setBlocking(true);
    }
    await waitForNotification(FINISHED_NOTIFICATION);
    await wait(200);

    // Assert
    expect(finished.getBlocking()).toBe(true);
    expect(rescheduledRan.getBlocking()).toBe(false);
  });

  test('destroys the aborted runtime that captured itself', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-self-capture',
      abortable: true,
    });
    const release = createSynchronizable(false);
    scheduleOnRuntime(runtime, () => {
      'worklet';
      (globalThis as Record<string, unknown>).__self = runtime;
      scheduleOnRN(onStarted);
      while (!release.getBlocking()) {
        // Wait until the test releases the job.
      }
    });

    // Act
    try {
      await waitForNotification(STARTED_NOTIFICATION);
      abortWorkletRuntime(runtime.runtimeId);
    } finally {
      release.setBlocking(true);
    }

    // Assert
    await expectEventually(() => isRuntimeAlive(runtime.runtimeId)).toBe(false);
  });

  test('refuses work sent by id while the aborted runtime is busy and after it is destroyed', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-by-id',
      abortable: true,
    });
    const release = createSynchronizable(false);
    scheduleOnRuntimeWithId(runtime.runtimeId, () => {
      'worklet';
      scheduleOnRN(onStarted);
      while (!release.getBlocking()) {
        // Wait until the test releases the job.
      }
    });
    const work = () => {
      'worklet';
      return 1;
    };
    const expectRefused = async () => {
      const message = await runOnRuntimeAsyncWithId(
        runtime.runtimeId,
        work
      ).then(
        () => 'resolved',
        (error: Error) => error.message
      );
      expect(message).toBe(ABORTED_MESSAGE);
      await expect(() =>
        runOnRuntimeSyncWithId(runtime.runtimeId, work)
      ).toThrow('aborted');
    };

    // Act & Assert
    try {
      await waitForNotification(STARTED_NOTIFICATION);
      abortWorkletRuntime(runtime.runtimeId);
      await expectRefused();
    } finally {
      release.setBlocking(true);
    }
    await expectEventually(() => isRuntimeAlive(runtime.runtimeId)).toBe(false);
    await expectRefused();
  });

  test('still reports the abort by id after the runtime object is collected', async () => {
    // Arrange
    const { runtimeId, runtimeRef } = createAbortedRuntime();

    // Act
    await expectEventually(() => {
      globalThis.gc?.();
      return runtimeRef.deref() === undefined;
    }).toBe(true);
    await expectEventually(() => isRuntimeAlive(runtimeId)).toBe(false);

    // Assert
    expect(abortWorkletRuntime(runtimeId)).toBe(true);
    await expect(() =>
      runOnRuntimeSyncWithId(runtimeId, () => {
        'worklet';
        return 1;
      })
    ).toThrow('aborted');
  });

  test('drops work scheduled on an aborted runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-schedule',
      abortable: true,
    });
    const ran = createSynchronizable(false);
    abortWorkletRuntime(runtime.runtimeId);

    const schedule = () =>
      scheduleOnRuntime(runtime, () => {
        'worklet';
        ran.setBlocking(true);
      });

    // Act
    if (__DEV__) {
      await expect(schedule).toThrow(
        'Dropped work scheduled on the aborted Worklet Runtime "abort-schedule"'
      );
    } else {
      await expect(schedule).not.toThrow();
    }
    await wait(200);

    // Assert
    expect(ran.getBlocking()).toBe(false);
  });

  bundleModeTest(
    'lets the running job run work synchronously on its own aborted runtime',
    async () => {
      // Arrange
      const runtime = createWorkletRuntime({
        name: 'abort-sync-self',
        abortable: true,
      });
      const release = createSynchronizable(false);
      const syncResult = createSynchronizable(0);
      scheduleOnRuntime(runtime, () => {
        'worklet';
        scheduleOnRN(onStarted);
        while (!release.getBlocking()) {
          // Wait until the test releases the job.
        }
        syncResult.setBlocking(
          runOnRuntimeSync(runtime, () => {
            'worklet';
            return 42;
          })
        );
        scheduleOnRN(onFinished);
      });

      // Act
      try {
        await waitForNotification(STARTED_NOTIFICATION);
        abortWorkletRuntime(runtime.runtimeId);
      } finally {
        release.setBlocking(true);
      }
      await waitForNotification(FINISHED_NOTIFICATION);

      // Assert
      expect(syncResult.getBlocking()).toBe(42);
    }
  );

  test('rejects runOnRuntimeAsync on an aborted runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-async-after',
      abortable: true,
    });
    abortWorkletRuntime(runtime.runtimeId);

    // Act
    const message = await runOnRuntimeAsync(runtime, () => {
      'worklet';
      return 1;
    }).then(
      () => 'resolved',
      (error: Error) => error.message
    );

    // Assert
    expect(message).toBe(ABORTED_MESSAGE);
  });

  bundleModeTest(
    'rejects runOnRuntimeAsync called by the running job of an aborted runtime',
    async () => {
      // Arrange
      const caller = createWorkletRuntime({
        name: 'abort-async-caller',
        abortable: true,
      });
      const target = createWorkletRuntime({
        name: 'abort-async-target',
        abortable: true,
      });
      const targetId = target.runtimeId;
      const release = createSynchronizable(false);
      const message = createSynchronizable('');
      const messageWithId = createSynchronizable('');
      const job = () => {
        'worklet';
        return 1;
      };
      scheduleOnRuntime(caller, () => {
        'worklet';
        scheduleOnRN(onStarted);
        while (!release.getBlocking()) {
          // Wait until the test releases the job.
        }
        runOnRuntimeAsync(target, job).catch((error: Error) => {
          message.setBlocking(error.message);
        });
        runOnRuntimeAsyncWithId(targetId, job).catch((error: Error) => {
          messageWithId.setBlocking(error.message);
        });
      });

      // Act
      try {
        await waitForNotification(STARTED_NOTIFICATION);
        abortWorkletRuntime(caller.runtimeId);
        abortWorkletRuntime(targetId);
        await expectEventually(() => isRuntimeAlive(targetId)).toBe(false);
      } finally {
        release.setBlocking(true);
      }

      // Assert
      await expectEventually(() => message.getBlocking()).toBe(ABORTED_MESSAGE);
      await expectEventually(() => messageWithId.getBlocking()).toBe(
        ABORTED_MESSAGE
      );
    }
  );

  test('throws when running work synchronously on an aborted runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-sync',
      abortable: true,
    });
    abortWorkletRuntime(runtime.runtimeId);

    // Act & Assert
    await expect(() =>
      runOnRuntimeSync(runtime, () => {
        'worklet';
        return 1;
      })
    ).toThrow('aborted');
  });

  test('returns true when the runtime is aborted, also for the second time', () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-twice',
      abortable: true,
    });

    // Act
    const first = abortWorkletRuntime(runtime.runtimeId);
    const second = abortWorkletRuntime(runtime.runtimeId);

    // Assert
    expect(first).toBe(true);
    expect(second).toBe(true);
  });

  test('throws when aborting the UI Runtime', async () => {
    await expect(() => abortWorkletRuntime(UIRuntimeId)).toThrow(
      'only Worker Runtimes can be aborted'
    );
  });

  test('can be called from the UI Runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-from-ui',
      abortable: true,
    });
    const runtimeId = runtime.runtimeId;

    // Act
    runOnUI(() => {
      'worklet';
      abortWorkletRuntime(runtimeId);
      scheduleOnRN(onAborted);
    })();
    await waitForNotification(ABORTED_NOTIFICATION);

    // Assert
    await expect(() =>
      runOnRuntimeSync(runtime, () => {
        'worklet';
        return 1;
      })
    ).toThrow('aborted');
  });

  test('can be called from a Worker Runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-from-worker',
      abortable: true,
    });
    const caller = createWorkletRuntime({ name: 'abort-caller' });
    const runtimeId = runtime.runtimeId;

    // Act
    scheduleOnRuntime(caller, () => {
      'worklet';
      abortWorkletRuntime(runtimeId);
      scheduleOnRN(onAborted);
    });
    await waitForNotification(ABORTED_NOTIFICATION);

    // Assert
    await expect(() =>
      runOnRuntimeSync(runtime, () => {
        'worklet';
        return 1;
      })
    ).toThrow('aborted');
  });

  test('returns false when the runtime does not exist', () => {
    expect(abortWorkletRuntime(987654)).toBe(false);
  });

  test('throws when the runtime was not created as abortable', async () => {
    // Arrange
    const runtime = createWorkletRuntime({ name: 'not-abortable' });

    // Act & Assert
    await expect(() => abortWorkletRuntime(runtime.runtimeId)).toThrow(
      'abortable: true'
    );
  });

  test('resolves the running runOnRuntimeAsync call and rejects the pending one', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-promises',
      abortable: true,
    });
    const release = createSynchronizable(false);
    const running = runOnRuntimeAsync(runtime, () => {
      'worklet';
      scheduleOnRN(onStarted);
      while (!release.getBlocking()) {
        // Wait until the test releases the job.
      }
      return 1;
    });
    const pending = runOnRuntimeAsync(runtime, () => {
      'worklet';
      return 2;
    });
    // Act
    try {
      await waitForNotification(STARTED_NOTIFICATION);
      abortWorkletRuntime(runtime.runtimeId);
    } finally {
      release.setBlocking(true);
    }
    const results = await Promise.all(
      [running, pending].map((promise) =>
        promise.then(
          (value) => `resolved ${value}`,
          (error: Error) => error.message
        )
      )
    );

    // Assert
    expect(results[0]).toBe('resolved 1');
    expect(results[1]).toBe(ABORTED_MESSAGE);
  });

  bundleModeTest(
    'does not crash when the aborted runtime queued a runOnRuntimeAsync call on itself',
    async () => {
      // Arrange
      const runtime = createWorkletRuntime({
        name: 'abort-self-queued',
        abortable: true,
      });
      const release = createSynchronizable(false);
      scheduleOnRuntime(runtime, () => {
        'worklet';
        runOnRuntimeAsync(runtime, () => {
          'worklet';
          return 1;
        }).catch(() => {});
        scheduleOnRN(onStarted);
        while (!release.getBlocking()) {
          // Wait until the test releases the job.
        }
      });
      // Act
      try {
        await waitForNotification(STARTED_NOTIFICATION);
        abortWorkletRuntime(runtime.runtimeId);
      } finally {
        release.setBlocking(true);
      }
      await wait(200);

      // Assert
      await expect(() =>
        runOnRuntimeSync(runtime, () => {
          'worklet';
          return 1;
        })
      ).toThrow('aborted');
    }
  );

  bundleModeTest(
    'does not crash when a promise of the aborted runtime settles on another runtime',
    async () => {
      // Arrange
      const runtime = createWorkletRuntime({
        name: 'abort-promise-host',
        abortable: true,
      });
      const target = createWorkletRuntime({ name: 'abort-promise-target' });
      const release = createSynchronizable(false);
      scheduleOnRuntime(runtime, () => {
        'worklet';
        runOnRuntimeAsync(target, () => {
          'worklet';
          scheduleOnRN(onStarted);
          while (!release.getBlocking()) {
            // Wait until the test releases the job.
          }
          return 1;
        }).catch(() => {});
      });

      // Act
      try {
        await waitForNotification(STARTED_NOTIFICATION);
        abortWorkletRuntime(runtime.runtimeId);
      } finally {
        release.setBlocking(true);
      }

      // Assert
      const value = await runOnRuntimeAsync(target, () => {
        'worklet';
        return 42;
      });
      expect(value).toBe(42);
    }
  );

  bundleModeTest(
    'runs the UI microtasks after the UI worklet that aborted the runtime',
    async () => {
      // Arrange
      const runtime = createWorkletRuntime({
        name: 'abort-ui-order',
        abortable: true,
      });
      const release = createSynchronizable(false);
      let order = '';
      const onOrder = (value: string) => {
        order = value;
        notify(ORDER_NOTIFICATION);
      };
      scheduleOnRuntime(runtime, () => {
        'worklet';
        scheduleOnRN(onStarted);
        while (!release.getBlocking()) {
          // Wait until the test releases the job.
        }
      });

      // Act
      try {
        await waitForNotification(STARTED_NOTIFICATION);
        runOnUI(() => {
          'worklet';
          const events: string[] = [];
          const record = (event: string) => {
            events.push(event);
            if (events.length === 3) {
              scheduleOnRN(onOrder, events.join(', '));
            }
          };
          runOnRuntimeAsync(runtime, () => {
            'worklet';
            return 1;
          }).catch(() => record('h'));
          queueMicrotask(() => record('m1'));
          abortWorkletRuntime(runtime.runtimeId);
          record('after abort');
        })();
        await waitForNotification(ORDER_NOTIFICATION);
      } finally {
        release.setBlocking(true);
      }

      // Assert
      expect(order).toBe('after abort, m1, h');
    }
  );

  test('rejects the pending runOnRuntimeAsyncWithId call', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-promise-with-id',
      abortable: true,
    });
    const release = createSynchronizable(false);
    scheduleOnRuntime(runtime, () => {
      'worklet';
      scheduleOnRN(onStarted);
      while (!release.getBlocking()) {
        // Wait until the test releases the job.
      }
    });
    const pending = runOnRuntimeAsyncWithId(runtime.runtimeId, () => {
      'worklet';
      return 1;
    });
    // Act
    try {
      await waitForNotification(STARTED_NOTIFICATION);
      abortWorkletRuntime(runtime.runtimeId);
    } finally {
      release.setBlocking(true);
    }
    const message = await pending.then(
      () => 'resolved',
      (error: Error) => error.message
    );

    // Assert
    expect(message).toBe(ABORTED_MESSAGE);
  });

  test('stops the timers of the aborted runtime', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-timers',
      abortable: true,
    });
    const ticks = createSynchronizable(0);
    scheduleOnRuntime(runtime, () => {
      'worklet';
      setInterval(() => {
        ticks.setBlocking((prev) => prev + 1);
      }, 10);
      scheduleOnRN(onStarted);
    });
    await waitForNotification(STARTED_NOTIFICATION);
    await wait(100);

    // Act
    abortWorkletRuntime(runtime.runtimeId);
    await wait(50);
    const ticksAfterAbort = ticks.getBlocking();
    await wait(200);

    // Assert
    expect(ticksAfterAbort > 0).toBe(true);
    expect(ticks.getBlocking()).toBe(ticksAfterAbort);
  });

  test('registers a custom serializable after a runtime was aborted', async () => {
    // Arrange
    const runtime = createWorkletRuntime({
      name: 'abort-registration',
      abortable: true,
    });
    abortWorkletRuntime(runtime.runtimeId);

    // Act & Assert
    await expect(() =>
      registerCustomSerializable({
        name: 'abort registration test',
        determine: (value: object): value is { __abortTest: true } => {
          'worklet';
          return (value as Record<string, unknown>).__abortTest === true;
        },
        pack: () => {
          'worklet';
          return {};
        },
        unpack: () => {
          'worklet';
          return { __abortTest: true };
        },
      })
    ).not.toThrow();
  });
});

function createAbortedRuntime() {
  const runtime = createWorkletRuntime({
    name: 'abort-collected',
    abortable: true,
  });
  abortWorkletRuntime(runtime.runtimeId);
  return { runtimeId: runtime.runtimeId, runtimeRef: new WeakRef(runtime) };
}

function isRuntimeAlive(runtimeId: number) {
  const isAlive = globalThis.__workletsModuleProxy.isRuntimeAlive as (
    runtimeId: number
  ) => boolean;
  return isAlive(runtimeId);
}
