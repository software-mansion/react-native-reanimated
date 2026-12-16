# createWorkletRuntime

`createWorkletRuntime` lets you create a new JS runtime which can be used to run [worklet functions](https://docs.swmansion.com/react-native-worklets/docs/unreleased/tutorials/concurrency-model#worklet-functions) possibly on different threads than [JS](https://docs.swmansion.com/react-native-worklets/docs/unreleased/tutorials/concurrency-model#the-react-native-model) or [UI thread](https://docs.swmansion.com/react-native-worklets/docs/unreleased/tutorials/concurrency-model#the-react-native-model). Use this function if you need to integrate with Worklet Runtimes in C++.

The return value represents the runtime. You can pass it to the C++ side using JSI (JavaScript Interface) for further operations.

## Reference

### Usage in JavaScript

The initializer runs in the new runtime **on the creating thread**, before `createWorkletRuntime` returns. It sets a global variable that the scheduled task later reads on the worker's own thread. Compare the thread IDs in the console: the initializer and creator match, while the scheduled task has a different ID.

```js
import {
  createWorkletRuntime,
  getCurrentThreadId,
  scheduleOnRuntime,
} from 'react-native-worklets';

function initialize() {
  'worklet';
  (globalThis.message = 'Ready');
  console.log('Initializer thread:', getCurrentThreadId());
}

function runTask() {
  'worklet';
  console.log(globalThis.message); // Ready
  console.log('Worker thread:', getCurrentThreadId());
}

const worker = createWorkletRuntime({
  name: 'background',
  initializer: initialize,
});
console.log('Creator thread:', getCurrentThreadId());
scheduleOnRuntime(worker, runTask);
```

### Usage in C++

```cpp
#include <worklets/WorkletRuntime/WorkletRuntime.h>

void scheduleNativeWork(
    facebook::jsi::Runtime &rnRuntime,
    const facebook::jsi::Value &runtimeValue) {
  auto worker = worklets::extractWorkletRuntime(rnRuntime, runtimeValue);

  worker->schedule([](facebook::jsi::Runtime &workerRuntime) {
    workerRuntime.global().setProperty(workerRuntime, "nativeWorkFinished", true);
  });
}
```

`rnRuntime` owns the incoming `runtimeValue`. The scheduled callback receives the worker's JSI runtime and runs on its queue with the runtime lock held. Keep the default queue and locking enabled for this example, and retain the Worker Runtime while its work is pending.

Use `worker->runSync(...)` for a short synchronous operation on the calling thread.

Type definitions

```typescript
type WorkletRuntime = {
  __hostObjectWorkletRuntime: never;
  readonly name: string;
  readonly runtimeId: number;
};

type WorkletRuntimeConfig = {
  name?: string;
  initializer?: () => void;
  animationQueuePollingRate?: number;
  enableNetworking?: boolean;
  abortable?: boolean;
  queue?: 'default' | object | null;
} & (
  | { enableEventLoop?: boolean; enableLocking?: true }
  | { enableEventLoop?: false; enableLocking: false }
);

function createWorkletRuntime(
  config?: WorkletRuntimeConfig
): WorkletRuntime;
```

### Arguments

#### `config`

Runtime configuration object.

##### `name`

A name of the runtime used in debugging. Defaults to `'anonymous'`.

##### `initializer`

An optional worklet function that will be run synchronously on the same thread immediately after the runtime is created. It can be used to inject some global variables or functions into the runtime.

##### `animationQueuePollingRate`

Time interval in milliseconds between polling of frame callbacks scheduled by `requestAnimationFrame`. Defaults to `16`.

##### `enableEventLoop`

Determines whether to enable the default event loop. Defaults to `true`. Always disabled on runtimes with `enableLocking: false` or `queue: null`.
When enabled, the runtime provides `setTimeout`, `setImmediate`, `setInterval`, `requestAnimationFrame`, `queueMicrotask`, `clearTimeout`, `clearInterval`, `clearImmediate`, and `cancelAnimationFrame`.

##### `enableNetworking`

Determines whether the [networking API](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/usage#running-network-requests-in-worklets) - `fetch`, `XMLHttpRequest`, `WebSocket` and their supporting globals - is installed on the Runtime. Defaults to `true`. Networking is available only in [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode) and needs the event loop, so it's always disabled when [`enableEventLoop`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#enableeventloop) is `false`.

##### `abortable`

Determines whether the Runtime can be stopped with [abortWorkletRuntime](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/abortWorkletRuntime). With a custom queue, the Runtime's pending jobs are dropped only if the queue implements `AsyncQueue::stop`. Defaults to `false`.

##### `enableLocking`

Determines whether access to the underlying JS runtime is synchronized with a mutex around every JSI operation. If not specified, it defaults to `true`.
Can be disabled only together with the Event Loop.

Runtime without locking doesn't receive HMR updates and new Custom Serializable registrations. In Bundle Mode, it also doesn't receive the [lazy chunks](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/lazyChunks) that the RN Runtime loads after the runtime was created. All of these updates run code on the runtime from another thread, and without the mutex Worklets cannot do that safely while your code may be using the runtime at the same time.

Disable only when you can guarantee thread safety of all access to the runtime.

##### `queue`

Controls the queue used for scheduling worklet functions on this runtime. Defaults to `'default'`.

* `'default'`: use the built-in queue implementation.
* An object implementing the C++ `AsyncQueue` interface from `<worklets/RunLoop/AsyncQueue.h>`: use the provided custom queue.
* `null`: do not attach any queue to the Runtime. Keep in mind that this disables the event loop and all asynchronous features like Promises, `setTimeout` etc. Use it if you're going to implement the event-loop for the Runtime yourself. In Bundle Mode, a Runtime without a queue doesn't receive the [lazy chunks](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/lazyChunks) that the RN Runtime loads after the Runtime was created, because Worklets can only deliver them as a job on the Runtime's queue.

### Returns

`createWorkletRuntime` returns a JavaScript object that represents the C++ `worklets::WorkletRuntime`. Use `worklets::extractWorkletRuntime` to get the runtime from this object in C++. It throws if the runtime was aborted and destroyed.

## Remarks

* Worklet runtimes come with `performance.now` and `console.*` methods installed out-of-the-box, plus the timers enabled by [`enableEventLoop`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#enableeventloop) and, in Bundle Mode with the event loop enabled, the networking APIs enabled by [`enableNetworking`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#enablenetworking). Other APIs are not available and need to be injected into the runtime or captured via worklet closure.

* In development mode, all unhandled errors thrown in the runtime (except for those thrown in `initializer`) will be caught and thus logged to the console and displayed in a LogBox.

## Platform compatibility

| Native    | Web           |
| --------- | ------------- |
| Supported | Not supported |
