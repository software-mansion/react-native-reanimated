import type { Blob } from '../packages/react-native-worklets/src/networking/Blob';
import { FileReader } from '../packages/react-native-worklets/src/networking/FileReader';

let reads: ('load' | 'error')[] = [];
let events = '';

export function chain(outcome: 'load' | 'error') {
  if (reads.length >= 3) return;
  reads = [...reads, outcome];
  events = '';
  const reader = new FileReader();
  const tasks: (() => void)[] = [];
  const original = globalThis.setTimeout;
  globalThis.setTimeout = ((task: () => void) =>
    tasks.push(task)) as unknown as typeof setTimeout;
  try {
    let index = 0;
    const start = () => {
      const success = reads[index++] === 'load';
      reader.readAsArrayBuffer(
        (success ? { __getBytes: () => new Uint8Array(0) } : {}) as Blob
      );
    };
    reader.onload = () => {
      events += 'load';
      if (index < reads.length) start();
    };
    reader.onerror = () => {
      events += 'error';
      if (index < reads.length) start();
    };
    reader.onloadend = () => {
      events += 'end';
    };
    start();
    for (const task of tasks) task();
  } finally {
    globalThis.setTimeout = original;
  }
}

export function onlyLastReadEnds() {
  return events === (reads.length === 0 ? '' : reads.join('') + 'end');
}
