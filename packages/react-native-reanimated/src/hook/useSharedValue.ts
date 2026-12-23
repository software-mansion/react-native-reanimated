'use strict';
import { useEffect, useState } from 'react';

import { cancelAnimation } from '../animation';
import type { SharedValue } from '../commonTypes';
import { makeMutable } from '../core';

/**
 * Lets you define [shared
 * values](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#shared-value)
 * in your components.
 *
 * A style change that React state drives can be a CSS transition
 * (`transitionProperty`), with no shared value.
 *
 * @param initialValue - The value you want to be initially stored to a `.value`
 *   property. You can also pass a function that returns the initial value; it
 *   is called once on mount. Useful when the initial value is expensive to
 *   compute.
 *
 *   **Warning:** Don't store functions (including worklets) inside shared
 *   values.
 * @returns A shared value with a single `.value` property initially set to the
 *   `initialValue` - {@link SharedValue}.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/core/useSharedValue
 * @see https://docs.swmansion.com/react-native-reanimated/docs/css-transitions/overview
 */
export function useSharedValue<Value>(
  initialValue: Value | (() => Value)
): SharedValue<Value> {
  const [mutable] = useState(() => {
    const value =
      typeof initialValue === 'function'
        ? (initialValue as () => Value)()
        : initialValue;

    return makeMutable(value);
  });

  useEffect(() => {
    return () => {
      cancelAnimation(mutable);
    };
  }, [mutable]);
  return mutable;
}
