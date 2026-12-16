'use strict';

type MetroHMRClient = {
  addModuleUpdateListener?: (
    listener: (code: string, sourceURL: string) => void
  ) => {
    remove: () => void;
  };
};

export function forwardModuleUpdatesToWorkletRuntimes(
  HMRClient: MetroHMRClient
) {
  const proxy = globalThis.__workletsModuleProxy;
  if (
    typeof HMRClient.addModuleUpdateListener !== 'function' ||
    typeof proxy.forwardModuleUpdate !== 'function'
  ) {
    return;
  }
  HMRClient.addModuleUpdateListener((code, sourceURL) => {
    proxy.forwardModuleUpdate?.(code, sourceURL);
  });
}
