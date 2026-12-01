'use strict';

export function makePersistentUIObject<TValue extends object>(
  value: TValue
): TValue {
  return value;
}
