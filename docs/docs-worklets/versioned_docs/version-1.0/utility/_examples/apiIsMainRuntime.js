import {
  isMainRuntime,
  createWorkletRuntime,
  scheduleOnUI,
  scheduleOnRuntime,
} from '@site/src/simulation/worklets';

export function* checkUI() {
  'worklet';
  yield console.log(isMainRuntime()); // false (UI Runtime)
}

export function* checkWorker() {
  'worklet';
  yield console.log(isMainRuntime()); // false (Worker Runtime)
}

export default function* main() {
  yield console.log(isMainRuntime()); // true (Main Runtime)
  yield scheduleOnUI(checkUI);
  const workerRuntime = yield createWorkletRuntime({ name: 'background' });
  yield scheduleOnRuntime(workerRuntime, checkWorker);
}
