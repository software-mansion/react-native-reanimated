import { getRuntimeKind } from 'react-native-worklets';

export function describeAbortedRuntimeChunk(label: string) {
  'worklet';
  return `${label}:aborted-runtime-chunk:${getRuntimeKind()}`;
}
