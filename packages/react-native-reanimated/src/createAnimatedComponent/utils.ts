'use strict';
import type { StyleProps } from '../commonTypes';
import type { CSSStyle } from '../css';
import { isCSSConfigProp, isPseudoSelectorValue } from '../css/utils';
import type { NestedArray } from './commonTypes';

export function normalizeTextProp(text: unknown): string {
  'worklet';
  if (typeof text === 'number') {
    return String(text);
  }
  if (typeof text === 'string' && text !== '') {
    return text;
  }
  return '\u200b'; // use zero-width space when text is empty to prevent collapsing of the Text component
}

export function flattenArray<T>(array: NestedArray<T>): T[] {
  if (!Array.isArray(array)) {
    return [array];
  }
  const resultArr: T[] = [];

  const _flattenArray = (arr: NestedArray<T>[]): void => {
    arr.forEach((item) => {
      if (Array.isArray(item)) {
        _flattenArray(item);
      } else {
        resultArr.push(item);
      }
    });
  };
  _flattenArray(array);
  return resultArr;
}

export const has = <K extends string>(
  key: K,
  x: unknown
): x is { [key in K]: unknown } => {
  if (typeof x === 'function' || typeof x === 'object') {
    if (x === null || x === undefined) {
      return false;
    } else {
      return key in x;
    }
  }
  return false;
};

type FilteredStyles = {
  cssStyle: CSSStyle | null;
  animatedStyles: StyleProps[];
};

export function filterStyles(styles: StyleProps[] | undefined): FilteredStyles {
  if (!styles) {
    return { animatedStyles: [], cssStyle: null };
  }

  return styles.reduce<FilteredStyles>(
    ({ animatedStyles, cssStyle }, style) => {
      if (style?.viewDescriptors) {
        animatedStyles.push(style);
      } else {
        cssStyle = { ...cssStyle, ...style } as CSSStyle;
      }
      return { animatedStyles, cssStyle };
    },
    { animatedStyles: [], cssStyle: null }
  );
}

/**
 * Assigns the values that a plain props or style object renders: CSS config
 * props are left out and pseudo selector values render their default. Returns
 * whether the object holds pseudo selector values.
 */
export function assignRenderedValues(
  props: Record<string, unknown>,
  animatedProps: Record<string, unknown>
): boolean {
  let hasPseudoSelectors = false;
  for (const key in animatedProps) {
    if (isCSSConfigProp(key)) {
      continue;
    }
    const value = animatedProps[key];
    if (isPseudoSelectorValue(value)) {
      hasPseudoSelectors = true;
      // Forward only the resting value; pseudo states are driven by
      // the CSS manager, like pseudo values in style are.
      if (value.default !== undefined) {
        props[key] = value.default;
      }
      continue;
    }
    props[key] = value;
  }
  return hasPseudoSelectors;
}
