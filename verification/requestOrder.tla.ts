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
  listenerFirst: boolean,
  removeOther: boolean
) {
  if (expected || (upload && type === 'readystatechange')) return;
  const xhr = new XMLHttpRequest();
  const target = upload ? xhr.upload : xhr;
  const handlers = target as unknown as Record<
    string,
    NetworkingEventListener | null
  >;
  const key = 'on' + type;
  const listener = () => {
    actual += 'L';
    if (removeOther) handlers[key] = null;
  };
  if (listenerFirst) target.addEventListener(type, listener);
  handlers[key] = () => {
    actual += 'old';
  };
  if (!listenerFirst) target.addEventListener(type, listener);
  handlers[key] = () => {
    actual += 'H';
    if (removeOther) target.removeEventListener(type, listener);
    target.addEventListener(type, () => {
      actual += 'late';
    });
  };
  expected = listenerFirst ? 'LH' : 'HL';
  if (removeOther) expected = expected[0];
  target.__dispatch(type);
}

export function onlyOriginalListenersInOrder() {
  return actual === expected;
}
