import {
  createShareable,
  scheduleOnMain,
  scheduleOnUI,
  UIRuntimeId,
} from '@site/src/simulation/worklets';

export default function* main() {
  const counter = yield createShareable(UIRuntimeId, 0);

  function* readOnMain() {
    const value = yield counter.getSync();
    yield console.log('Main:', value); // 1
  }

  function* incrementOnUI() {
    'worklet';
    yield (counter.value += 1);
    yield console.log('UI:', counter.value); // 1
    yield scheduleOnMain(readOnMain);
  }

  yield scheduleOnUI(incrementOnUI);
}
