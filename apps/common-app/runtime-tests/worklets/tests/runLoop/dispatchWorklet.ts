import {
  RuntimeKind,
  scheduleOnRuntimeWithId,
  UIRuntimeId,
} from 'react-native-worklets';

import { getSharedTestWorkletRuntime } from '../../../ReJest/RuntimeTestsApi';

export function dispatchWorklet(worklet: () => void, runtimeKind: RuntimeKind) {
  const runtimeId =
    runtimeKind === RuntimeKind.UI
      ? UIRuntimeId
      : getSharedTestWorkletRuntime().runtimeId;
  scheduleOnRuntimeWithId(runtimeId, worklet);
}
