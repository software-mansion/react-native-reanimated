'use strict';

type Callback = () => void;

export type Queue = {
  timeoutCallbacks: Map<number, Callback>;
};

export function setupTaskQueue() {
  'worklet';
  const queue: Queue = {
    timeoutCallbacks: new Map(),
  };
  globalThis.__taskQueue = queue;

  globalThis.__runTimeoutCallback = function (handlerId: number) {
    const task = queue.timeoutCallbacks.get(handlerId);
    queue.timeoutCallbacks.delete(handlerId);
    task?.();
  };
}

export function pushTask(callback: Callback, handlerId: number, delay: number) {
  'worklet';
  const queue = globalThis.__taskQueue;
  queue.timeoutCallbacks.set(handlerId, callback);
  globalThis.__scheduleTimeoutCallback(delay, handlerId);
}
