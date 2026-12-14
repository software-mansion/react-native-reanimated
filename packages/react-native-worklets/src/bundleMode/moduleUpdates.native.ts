'use strict';

import type MetroHMRClient from 'metro-runtime/src/modules/HMRClient';

export function forwardModuleUpdatesToWorkletRuntimes() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const HMRClient = require('metro-runtime/src/modules/HMRClient') as Partial<
    typeof MetroHMRClient
  >;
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
