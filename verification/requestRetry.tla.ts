import { XMLHttpRequest } from '../packages/react-native-worklets/src/networking/XMLHttpRequest';

let attempts: ('reject' | 'send' | 'reopen' | 'abort')[] = [];
let starts = 0;
let sends = 0;
let failures = 0;

export function tryBody(kind: 'reject' | 'send' | 'reopen' | 'abort') {
  if (attempts.length >= 4 || sends > 0) return;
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
        if (attempt === 'reject') xhr.send(invalid);
        else if (attempt === 'send') xhr.send('ok');
        else
          xhr.send({
            toString() {
              if (attempt === 'reopen')
                xhr.open('PUT', 'https://example.com/new');
              else xhr.abort();
              return 'ok';
            },
          });
      } catch {
        failures++;
      }
    }
  } finally {
    globalThis.__workletsNetworking = old;
  }
}

export function onlyValidBodiesStart() {
  const valid = attempts.some((attempt) => attempt !== 'reject') ? 1 : 0;
  return (
    starts === valid && sends === valid && failures === attempts.length - valid
  );
}

function unexpectedCall(): never {
  throw new Error('Unexpected networking call');
}
