'use strict';

import type {
  createWorkletRuntime as createWorkletRuntimeFromWorklets,
  isWorkletFunction as isWorkletFunctionFromWorklets,
  WorkletRuntime as WorkletRuntimeFromWorklets,
} from 'react-native-worklets';

/**
 * @deprecated Please import [`createWorkletRuntime` directly from
 *   `react-native-worklets`](https://docs.swmansion.com/react-native-worklets/docs/threading/createWorkletRuntime/)
 *   instead of `react-native-reanimated`.
 */
export const createWorkletRuntime: typeof createWorkletRuntimeFromWorklets =
  () => {
    throw new Error(
      '[Reanimated] `createWorkletRuntime` is not supported on web.'
    );
  };

/**
 * @deprecated Please import `WorkletRuntime` directly from
 *   `react-native-worklets` instead of `react-native-reanimated`.
 */
export type WorkletRuntime = WorkletRuntimeFromWorklets;

/**
 * @deprecated Please import [`isWorkletFunction` directly from
 *   `react-native-worklets`](https://docs.swmansion.com/react-native-worklets/docs/utility/isWorkletFunction/)
 *   instead of `react-native-reanimated`.
 */
export const isWorkletFunction: typeof isWorkletFunctionFromWorklets = ((
  value: unknown
) =>
  typeof value === 'function' &&
  !!(value as unknown as Record<string, unknown>)
    .__workletHash) as typeof isWorkletFunctionFromWorklets;
