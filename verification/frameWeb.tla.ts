import FrameCallbackRegistryJS from '../packages/react-native-reanimated/src/frameCallback/FrameCallbackRegistryJS.ts';

let steps: ('remove' | 'stop' | 'start')[] = [];
let valid = true;

export function staleCall(action: 'remove' | 'stop' | 'start') {
  if (steps.length >= 3) return;
  steps = [...steps, action];
  const registry = new FrameCallbackRegistryJS();
  const id = registry.registerFrameCallback(() => {});
  registry.unregisterFrameCallback(id);
  const live = registry.registerFrameCallback(() => {});
  let scheduled = 0;
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => ++scheduled;
  try {
    for (const step of steps) {
      if (step === 'remove') registry.unregisterFrameCallback(id);
      else registry.manageStateFrameCallback(id, step === 'start');
    }
    if (scheduled !== 0) valid = false;
    registry.manageStateFrameCallback(live, true);
    if (scheduled !== 1) valid = false;
  } finally {
    globalThis.requestAnimationFrame = original;
  }
}

export function onlyLiveCallbackSchedulesFrame() {
  return valid;
}
