import {
  createWorkletRuntime,
  heapVariable,
  scheduleOnMain,
  scheduleOnRuntime,
  setInterval,
} from '@site/src/simulation/worklets';

export default function* main() {
  const worker = yield createWorkletRuntime();

  const polledResult = yield heapVariable('polledResult', -1);
  function* pollResult(value) {
    polledResult.value = yield value;
  }

  function* taskDispatch() {
    const result = yield heapVariable('result', -1);

    function* task() {
      yield result.value++;
      yield scheduleOnMain(pollResult, result.value);
    }

    yield setInterval(task, 16);
  }

  yield scheduleOnRuntime(worker, taskDispatch);

  function* synchronize() {
    yield console.log(polledResult.value);
  }

  yield setInterval(synchronize, 80); // Only once in a while
}
