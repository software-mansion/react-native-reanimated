import { execFile } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const MAX_READS = 5;
const SAMPLE_INTERVAL_MS = 250;

const execFileAsync = promisify(execFile);

const device = process.env.ARGENT_DEVICE_ID;
if (!device) {
  throw new Error('Run the test with Argent and select a device.');
}
await tap(device, 'block-js-thread');
await expectSharedValueToChangeWhileReactStateStops(device);

async function tap(udid, identifier) {
  const { roots } = await callArgent('ui-tree', { udid });
  const { frame } = findNode(roots, identifier);
  await callArgent('gesture-tap', {
    udid,
    x: frame.x + frame.width / 2,
    y: frame.y + frame.height / 2,
  });
}

async function expectSharedValueToChangeWhileReactStateStops(udid) {
  const samples = [await readCounters(udid)];
  let consecutiveMatches = 0;
  for (let read = 1; read < MAX_READS; read++) {
    await wait(SAMPLE_INTERVAL_MS);
    const previous = samples.at(-1);
    const current = await readCounters(udid);
    samples.push(current);
    if (
      current.reactState === previous.reactState &&
      current.sharedValue > previous.sharedValue
    ) {
      consecutiveMatches += 1;
      if (consecutiveMatches === 2) {
        return;
      }
    } else {
      consecutiveMatches = 0;
    }
  }
  throw new Error(
    `Expected two increases in the shared value while React state stayed fixed. Samples: ${JSON.stringify(samples)}`
  );
}

async function callArgent(tool, args) {
  const { stdout } = await execFileAsync('argent', [
    'run',
    tool,
    '--args',
    JSON.stringify(args),
    '--json',
  ]);
  return JSON.parse(stdout);
}

function findNode(nodes, identifier) {
  const node = findNodeOrUndefined(nodes, identifier);
  if (node === undefined) {
    throw new Error(`No element has the id ${identifier}`);
  }
  return node;
}

async function readCounters(udid) {
  const { roots } = await callArgent('ui-tree', { udid });
  return {
    sharedValue: countOf(findNode(roots, 'shared-value-count')),
    reactState: countOf(findNode(roots, 'react-state-count')),
  };
}

function findNodeOrUndefined(nodes, identifier) {
  for (const node of nodes) {
    if (node.identifier === identifier) {
      return node;
    }
    const match = findNodeOrUndefined(node.children, identifier);
    if (match !== undefined) {
      return match;
    }
  }
  return undefined;
}

function countOf(node) {
  const text = node.value ?? node.label;
  if (!/^\d+$/.test(text)) {
    throw new Error(`Expected a number in ${node.identifier}, got ${text}`);
  }
  return Number(text);
}
