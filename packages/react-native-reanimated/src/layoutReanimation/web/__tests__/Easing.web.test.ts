'use strict';

import { Easing } from '../../../Easing';
import { getEasingName, maybeGetBezierEasing } from '../Easing';

describe('Bezier layout easing', () => {
  test('reads explicit control points rather than compiler closure internals', () => {
    const easing = Easing.bezier(0.1, 0.2, 0.3, 0.4);
    expect(maybeGetBezierEasing(easing)).toBe(
      'cubic-bezier(0.1, 0.2, 0.3, 0.4)'
    );
  });

  test('does not interpret unrelated factories as Bezier easings', () => {
    expect(maybeGetBezierEasing({ factory: () => (x) => x })).toBeNull();
  });
});

describe('Easing name', () => {
  test('maps Easing functions to their names', () => {
    expect(getEasingName(Easing.linear)).toBe('linear');
    expect(getEasingName(Easing.exp)).toBe('exp');
    expect(getEasingName((t: number) => t)).toBeUndefined();
  });

  test('does not add properties to Easing functions', () => {
    // In Bundle Mode the Easing functions are shared with Worklet Runtimes
    // and non-extensible in dev, so changing them throws on Fast Refresh.
    for (const easing of Object.values(Easing)) {
      expect(Object.getOwnPropertySymbols(easing)).toEqual([]);
    }
  });
});
