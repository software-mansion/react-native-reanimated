import { createWorkletRuntime } from '..';

export function createWorkletRuntimeTypeTests() {
  const initializer = () => {
    'worklet';
  };

  // Correct usage - no parameters at all.
  createWorkletRuntime();

  // Correct usage - empty config object.
  createWorkletRuntime({});

  // Correct usage - config object with name.
  createWorkletRuntime({
    name: 'test',
  });

  // Correct usage - config object with initializer.
  createWorkletRuntime({
    initializer,
  });

  // Correct usage - config object with a custom queue.
  createWorkletRuntime({
    queue: {},
  });

  // Correct usage - config object with the default queue sentinel.
  createWorkletRuntime({
    queue: 'default',
  });

  // Correct usage - config object with no queue.
  createWorkletRuntime({
    queue: null,
  });

  // Correct usage - config object with enableLocking = true.
  createWorkletRuntime({
    enableLocking: true,
  });

  // Correct usage - config object with enableLocking = false.
  createWorkletRuntime({
    enableLocking: false,
  });

  // Correct usage - config object with enableLocking = false and no queue.
  createWorkletRuntime({
    enableLocking: false,
    queue: null,
  });

  // Correct usage - config object with enableLocking = false and a custom queue.
  createWorkletRuntime({
    enableLocking: false,
    queue: {},
  });

  // Correct usage - config object with enableEventLoop = true.
  createWorkletRuntime({
    enableEventLoop: true,
  });

  // Correct usage - config object with enableEventLoop = false.
  createWorkletRuntime({
    enableEventLoop: false,
  });

  // Correct usage - config object with enableEventLoop = true and enableLocking = true.
  createWorkletRuntime({
    enableEventLoop: true,
    enableLocking: true,
  });

  // Correct usage - config object with enableEventLoop = false and enableLocking = true.
  createWorkletRuntime({
    enableEventLoop: false,
    enableLocking: true,
  });

  // Correct usage - config object with enableEventLoop = false and enableLocking = false.
  createWorkletRuntime({
    enableEventLoop: false,
    enableLocking: false,
  });

  createWorkletRuntime({
    // @ts-expect-error - Wrong name type in config object
    name: 123,
  });

  createWorkletRuntime({
    name: 'test',
    // @ts-expect-error - Not existing parameter
    test: 'test',
    initializer,
  });

  // @ts-expect-error - Positional parameters were removed
  createWorkletRuntime('test', initializer);

  createWorkletRuntime({
    // @ts-expect-error - Unknown queue sentinel string
    queue: 'custom',
  });

  createWorkletRuntime({
    // @ts-expect-error - `useDefaultQueue` was removed in favor of `queue`
    useDefaultQueue: false,
  });

  createWorkletRuntime({
    // @ts-expect-error - Wrong enableLocking type in config object
    enableLocking: 'false',
  });

  createWorkletRuntime({
    // @ts-expect-error - Wrong enableEventLoop type in config object
    enableEventLoop: 'false',
  });

  createWorkletRuntime({
    enableEventLoop: true,
    // @ts-expect-error - The event loop cannot be enabled when locking is disabled
    enableLocking: false,
  });
}
