'use strict';
import { checkSharedValueUsage } from '../src/hook/useAnimatedStyleCommon';

const sharedValue = { _isReanimatedSharedValue: true, value: 0.5 };

describe('checkSharedValueUsage', () => {
  it('accepts a plain object that has a value property', () => {
    expect(() =>
      checkSharedValueUsage({
        modifiers: [{ $type: 'opacity', value: 0.5 }],
      })
    ).not.toThrow();
  });

  it('throws when a shared value is passed instead of its value', () => {
    expect(() => checkSharedValueUsage({ opacity: sharedValue })).toThrow(
      'Invalid value passed to `opacity`'
    );
  });

  it('throws for a shared value inside an array', () => {
    expect(() =>
      checkSharedValueUsage({ transform: [{ translateX: sharedValue }] })
    ).toThrow('Invalid value passed to `translateX`');
  });
});
