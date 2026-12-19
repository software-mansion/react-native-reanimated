import { prepareUIRegistry } from '../packages/react-native-reanimated/src/frameCallback/FrameCallbackRegistryUI.native';

let actions: ('keep' | 'restart' | 'stop' | 'remove')[] = [];
let valid = true;

export function frame(action: 'keep' | 'restart' | 'stop' | 'remove') {
  if (actions.length >= 3) return;
  actions = [...actions, action];
  checkFrames(false);
  checkFrames(true);
}

function checkFrames(withSecond: boolean) {
  const previous = globalThis._frameCallbackRegistry;
  const original = globalThis.requestAnimationFrame;
  let queue: FrameRequestCallback[] = [];
  globalThis.requestAnimationFrame = (cb) => queue.push(cb);
  try {
    prepareUIRegistry();
    const registry = globalThis._frameCallbackRegistry;
    let calls = 0;
    let secondCalls = 0;
    let step = 0;
    let active = true;
    registry.registerFrameCallback((info) => {
      calls++;
      if (
        info.timeSincePreviousFrame !== null &&
        info.timeSincePreviousFrame !== 16
      )
        valid = false;
      if (calls > 1) return;
      const change = actions[step];
      if (change === 'remove') registry.unregisterFrameCallback(1);
      else if (change !== 'keep') {
        registry.manageStateFrameCallback(1, false);
        if (change === 'restart') {
          if (withSecond) registry.manageStateFrameCallback(2, false);
          registry.manageStateFrameCallback(1, true);
          if (withSecond) registry.manageStateFrameCallback(2, true);
        }
      }
    }, 1);
    registry.manageStateFrameCallback(1, true);
    let secondStart = 0;
    if (withSecond) {
      registry.registerFrameCallback((info) => {
        secondCalls++;
        const elapsed = (step - secondStart) * 16;
        if (
          info.timeSinceFirstFrame !== elapsed ||
          info.timeSincePreviousFrame !== (elapsed === 0 ? null : 16)
        )
          valid = false;
      }, 2);
      registry.manageStateFrameCallback(2, true);
    }
    for (const change of actions) {
      calls = 0;
      secondCalls = 0;
      if (active && change === 'restart') secondStart = step;
      const pending = queue;
      queue = [];
      for (const callback of pending) callback(step * 16);
      if (calls !== (active ? 1 : 0)) valid = false;
      if (secondCalls !== (withSecond ? 1 : 0)) valid = false;
      if (change === 'remove' || change === 'stop') active = false;
      step++;
    }
  } finally {
    globalThis._frameCallbackRegistry = previous;
    globalThis.requestAnimationFrame = original;
  }
}

export function callsAndTimingMatch() {
  return valid;
}
