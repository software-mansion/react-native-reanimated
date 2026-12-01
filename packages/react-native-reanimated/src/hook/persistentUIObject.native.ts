'use strict';

import {
  createSerializable,
  hasSerializableMapping,
  setSerializableMapping,
} from 'react-native-worklets';

export function makePersistentUIObject<TValue extends object>(
  value: TValue
): TValue {
  if (!hasSerializableMapping(value)) {
    setSerializableMapping(value, createSerializable(value, true));
  }
  return value;
}
