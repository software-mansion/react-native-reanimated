import { getRuntimeKind } from 'react-native-worklets';

export function describeNestedRuntimeChunk(label: string) {
  'worklet';
  return `${label}:nested-runtime-chunk:${getRuntimeKind()}`;
}
