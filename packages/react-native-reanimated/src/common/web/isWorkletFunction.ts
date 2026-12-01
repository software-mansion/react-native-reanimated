'use strict';

import type { isWorkletFunction as isWorkletFunctionFromWorklets } from 'react-native-worklets';

export const isWorkletFunction: typeof isWorkletFunctionFromWorklets = ((
  value: unknown
) =>
  typeof value === 'function' &&
  !!(value as unknown as Record<string, unknown>)
    .__workletHash) as typeof isWorkletFunctionFromWorklets;
