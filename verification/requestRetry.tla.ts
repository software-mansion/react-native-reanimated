import { XMLHttpRequest } from '../packages/react-native-worklets/src/networking/XMLHttpRequest';

let attempts: ('reject' | 'send')[] = [];
let starts = 0;
let sends = 0;
let failures = 0;

export function tryBody(kind: 'reject' | 'send') {
  if (attempts.length >= 4 || attempts.includes('send')) return;
  attempts = [...attempts, kind];
  const old = globalThis.__workletsNetworking;
  const xhr = new XMLHttpRequest();
  starts = 0;
  sends = 0;
  failures = 0;
  globalThis.__workletsNetworking = {
    sendRequest: () => ++sends,
    abortRequest: unexpectedCall,
    decodeText: unexpectedCall,
    connectWebSocket: unexpectedCall,
    sendWebSocketText: unexpectedCall,
    sendWebSocketBinary: unexpectedCall,
    closeWebSocket: unexpectedCall,
  };
  try {
    xhr.open('POST', 'https://example.com/');
    xhr.onloadstart = () => {
      starts++;
    };
    const invalid = {
      toString() {
        throw new TypeError('invalid body');
      },
    };
    for (const attempt of attempts) {
      try {
        xhr.send(attempt === 'reject' ? invalid : 'ok');
      } catch {
        failures++;
      }
    }
  } finally {
    globalThis.__workletsNetworking = old;
  }
}

export function onlyValidBodiesStart() {
  const valid = attempts.includes('send') ? 1 : 0;
  return (
    starts === valid && sends === valid && failures === attempts.length - valid
  );
}

function unexpectedCall(): never {
  throw new Error('Unexpected networking call');
}
