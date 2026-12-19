import FrameCallbackRegistryJS from '../packages/react-native-reanimated/src/frameCallback/FrameCallbackRegistryJS.ts';

let steps: ('remove' | 'stop' | 'start')[] = [];
let scheduled = 0;

export function staleCall(action: 'remove' | 'stop' | 'start') {
  if (steps.length >= 3) return;
  steps = [...steps, action];
  const registry = new FrameCallbackRegistryJS();
  const id = registry.registerFrameCallback(() => {});
  registry.unregisterFrameCallback(id);
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => ++scheduled;
  try {
    for (const step of steps) {
      if (step === 'remove') registry.unregisterFrameCallback(id);
      else registry.manageStateFrameCallback(id, step === 'start');
    }
  } finally {
    globalThis.requestAnimationFrame = original;
  }
}

export function removedStaysInactive() {
  return scheduled === 0;
}
