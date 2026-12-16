'use strict';

type MetroHMRClient = {
  addModuleUpdateListener?: (
    listener: (code: string, sourceURL: string) => void
  ) => { remove: () => void };
};

export function forwardModuleUpdatesToWorkletRuntimes() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const HMRClient =
    require('metro-runtime/src/modules/HMRClient') as MetroHMRClient;
  const proxy = globalThis.__workletsModuleProxy;
  if (
    typeof HMRClient.addModuleUpdateListener !== 'function' ||
    typeof proxy.propagateModuleUpdate !== 'function'
  ) {
    return;
  }
  HMRClient.addModuleUpdateListener((code, sourceURL) => {
    proxy.propagateModuleUpdate?.(code, sourceURL);
  });
}
