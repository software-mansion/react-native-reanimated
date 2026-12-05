'use strict';
import { checkSharedValueUsage } from '../src/hook/useAnimatedStyleCommon';

describe('checkSharedValueUsage', () => {
  it('accepts plain objects that have a value property', () => {
    expect(() =>
      checkSharedValueUsage([{ $type: 'opacity', value: 0.5 }], 'transform')
    ).not.toThrow();
  });

  it('throws when a SharedValue is passed instead of its value', () => {
    const sharedValue = { _isReanimatedSharedValue: true, value: 0.5 };
    expect(() => checkSharedValueUsage(sharedValue as never, 'opacity')).toThrow(
      'Invalid value passed to `opacity`'
    );
  });
});
