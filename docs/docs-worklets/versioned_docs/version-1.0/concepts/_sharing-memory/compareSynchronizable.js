import {
  createSynchronizable,
  scheduleOnMain,
  scheduleOnUI,
} from '@site/src/simulation/worklets';

export default function* main() {
  const counter = yield createSynchronizable(0);

  function* readOnMain() {
    yield console.log('Main:', counter.getBlocking()); // 1
  }

  function* incrementOnUI() {
    'worklet';
    yield counter.setBlocking((value) => value + 1);
    yield console.log('UI:', counter.getBlocking()); // 1
    yield scheduleOnMain(readOnMain);
  }

  yield scheduleOnUI(incrementOnUI);
}
