import { AbortController } from '../packages/react-native-worklets/src/networking/AbortController';

let registrations: ('listener' | 'handler' | 'clear')[] = [];
let actual = '';
let expected = '';

export function register(kind: 'listener' | 'handler' | 'clear') {
  if (registrations.length >= 4) return;
  registrations = [...registrations, kind];
  if (kind === 'clear') {
    expected = expected.replace('H', '');
  } else {
    const label = kind === 'listener' ? 'L' : 'H';
    if (!expected.includes(label)) expected += label;
  }
  const controller = new AbortController();
  const signal = controller.signal;
  actual = '';
  const listener = () => {
    actual += 'L';
  };
  for (const step of registrations) {
    if (step === 'listener') signal.addEventListener('abort', listener);
    else if (step === 'clear') signal.onabort = null;
    else
      signal.onabort = () => {
        actual += 'H';
      };
  }
  controller.abort('first');
  controller.abort('second');
}

export function notifiedOnceInOrder() {
  return actual === expected;
}
