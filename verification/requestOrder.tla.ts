import type { NetworkingEventListener } from '../packages/react-native-worklets/src/networking/events';
import { XMLHttpRequest } from '../packages/react-native-worklets/src/networking/XMLHttpRequest';

let actual = '';
let expected = '';

export function dispatch(
  upload: boolean,
  type:
    | 'loadstart'
    | 'progress'
    | 'load'
    | 'loadend'
    | 'error'
    | 'timeout'
    | 'abort'
    | 'readystatechange',
  listenerFirst: boolean
) {
  if (expected || (upload && type === 'readystatechange')) return;
  const xhr = new XMLHttpRequest();
  const target = upload ? xhr.upload : xhr;
  const handlers = target as unknown as Record<string, NetworkingEventListener>;
  const key = 'on' + type;
  const listener = () => {
    actual += 'L';
  };
  if (listenerFirst) target.addEventListener(type, listener);
  handlers[key] = () => {
    actual += 'old';
  };
  if (!listenerFirst) target.addEventListener(type, listener);
  handlers[key] = () => {
    actual += 'H';
    target.addEventListener(type, () => {
      actual += 'late';
    });
  };
  expected = listenerFirst ? 'LH' : 'HL';
  target.__dispatch(type);
}

export function onlyOriginalListenersInOrder() {
  return actual === expected;
}
