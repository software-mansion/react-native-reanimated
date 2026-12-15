import {
  createWorkletRuntime,
  runOnRuntimeSync,
  scheduleOnMain,
  scheduleOnRuntime,
} from 'react-native-worklets';

import {
  describe,
  expect,
  notify,
  test,
  waitForNotification,
} from '../../../ReJest/RuntimeTestsApi';

const INITIALIZER_CALLED_NOTIFICATION = 'INITIALIZER_CALLED_NOTIFICATION';
const EVENT_LOOP_CHECKED_NOTIFICATION = 'EVENT_LOOP_CHECKED_NOTIFICATION';
const LONG_INITIALIZER_NOTIFICATION = 'LONG_INITIALIZER_NOTIFICATION';
const SCHEDULED_WORKLET_NOTIFICATION = 'SCHEDULED_WORKLET_NOTIFICATION';

describe('createWorkletRuntime', () => {
  test('should create a worklet runtime by passing config with only name', () => {
    // Arrange & Act
    const runtime = createWorkletRuntime({
      name: 'test',
    });

    // Assert
    expect(runtime.name).toBe('test');
    expect(runtime.toString()).toBe('[WorkletRuntime "test"]');
  });

  test('should create a worklet runtime by passing config with name and initializer', async () => {
    // Arrange
    let initializerCalled = false;
    const onJSCallback = () => {
      initializerCalled = true;
      notify(INITIALIZER_CALLED_NOTIFICATION);
    };
    const initializer = () => {
      'worklet';
      scheduleOnMain(onJSCallback);
    };

    // Act
    const runtime = createWorkletRuntime({
      name: 'test',
      initializer,
    });
    await waitForNotification(INITIALIZER_CALLED_NOTIFICATION);

    // Assert
    expect(initializerCalled).toBe(true);
    expect(runtime.name).toBe('test');
    expect(runtime.toString()).toBe('[WorkletRuntime "test"]');
  });

  test('should give unique names to anonymous runtimes created on different runtimes', () => {
    // Arrange
    const workerRuntime = createWorkletRuntime();

    // Act
    const nestedNames = runOnRuntimeSync(workerRuntime, () => {
      'worklet';
      return [createWorkletRuntime().name, createWorkletRuntime().name];
    });
    const names = [
      workerRuntime.name,
      ...nestedNames,
      createWorkletRuntime().name,
    ];

    // Assert
    expect(new Set(names).size).toBe(names.length);
    names.forEach((name) => {
      expect(name.startsWith('anonymous-')).toBe(true);
    });
  });

  test('should not provide the event loop when enableEventLoop is false', async () => {
    // Arrange
    let availableMethods: string[] = [];
    const onChecked = (methods: string[]) => {
      availableMethods = methods;
      notify(EVENT_LOOP_CHECKED_NOTIFICATION);
    };

    // Act
    const runtime = createWorkletRuntime({
      name: 'test',
      enableEventLoop: false,
    });
    scheduleOnRuntime(runtime, () => {
      'worklet';
      const methods = [
        'setTimeout',
        'setImmediate',
        'setInterval',
        'requestAnimationFrame',
        'queueMicrotask',
        'clearTimeout',
        'clearInterval',
        'clearImmediate',
        'cancelAnimationFrame',
      ];
      const globals = globalThis as unknown as Record<string, unknown>;
      scheduleOnMain(
        onChecked,
        methods.filter((method) => globals[method] !== undefined)
      );
    });
    await waitForNotification(EVENT_LOOP_CHECKED_NOTIFICATION);

    // Assert
    expect(availableMethods.length).toBe(0);
  });

  test('should run a long-running initializer on a runtime with disabled locking', async () => {
    // Arrange
    let initializerDuration = 0;
    let scheduledValue = 0;
    const onInitializerDone = (duration: number) => {
      initializerDuration = duration;
      notify(LONG_INITIALIZER_NOTIFICATION);
    };
    const onWorkletDone = (value: number) => {
      scheduledValue = value;
      notify(SCHEDULED_WORKLET_NOTIFICATION);
    };
    const initializer = () => {
      'worklet';
      const start = performance.now();
      let elapsed = 0;
      while (elapsed < 500) {
        elapsed = performance.now() - start;
      }
      scheduleOnMain(onInitializerDone, elapsed);
    };

    // Act
    const runtime = createWorkletRuntime({
      name: 'test',
      enableLocking: false,
      initializer,
    });
    await waitForNotification(LONG_INITIALIZER_NOTIFICATION);
    scheduleOnRuntime(runtime, () => {
      'worklet';
      scheduleOnMain(onWorkletDone, 42);
    });
    await waitForNotification(SCHEDULED_WORKLET_NOTIFICATION);

    // Assert
    expect(initializerDuration >= 500).toBe(true);
    expect(scheduledValue).toBe(42);
    expect(runtime.name).toBe('test');
  });

  if (!__DEV__) {
    test('throws when the initializer throws', async () => {
      await expect(() => {
        createWorkletRuntime({
          name: 'test',
          initializer: () => {
            'worklet';
            throw new Error('Initializer error');
          },
        });
      }).toThrow('Initializer error');
    });
  }
});
