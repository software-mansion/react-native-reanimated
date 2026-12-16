import { afterEach, describe, expect, jest, test } from '@jest/globals';

type Listener = (code: string, sourceURL: string) => void;

const listeners: Listener[] = [];
const mockHMRClient: { addModuleUpdateListener?: unknown } = {};

jest.mock('metro-runtime/src/modules/HMRClient', () => mockHMRClient);

const proxyGlobal = globalThis as unknown as {
  __workletsModuleProxy: {
    propagateModuleUpdate?: (code: string, sourceURL: string) => void;
  };
};

describe('forwardModuleUpdatesToWorkletRuntimes', () => {
  afterEach(() => {
    listeners.length = 0;
    delete mockHMRClient.addModuleUpdateListener;
  });

  test('forwards each module update from Metro to the Worklet Runtimes', () => {
    const propagateModuleUpdate = jest.fn();
    proxyGlobal.__workletsModuleProxy = { propagateModuleUpdate };
    mockHMRClient.addModuleUpdateListener = (listener: Listener) => {
      listeners.push(listener);
      return { remove: () => {} };
    };
    const { forwardModuleUpdatesToWorkletRuntimes } =
      require('../src/bundleMode/moduleUpdates.native') as typeof import('../src/bundleMode/moduleUpdates.native');

    forwardModuleUpdatesToWorkletRuntimes();
    listeners[0]('code-1', 'module-1.js');

    expect(listeners).toHaveLength(1);
    expect(propagateModuleUpdate).toHaveBeenCalledWith('code-1', 'module-1.js');
  });

  test('does nothing on Metro 0.88.1 and older, which have no module update listener', () => {
    const propagateModuleUpdate = jest.fn();
    proxyGlobal.__workletsModuleProxy = { propagateModuleUpdate };
    const { forwardModuleUpdatesToWorkletRuntimes } =
      require('../src/bundleMode/moduleUpdates.native') as typeof import('../src/bundleMode/moduleUpdates.native');

    expect(() => forwardModuleUpdatesToWorkletRuntimes()).not.toThrow();
    expect(propagateModuleUpdate).not.toHaveBeenCalled();
  });
});
