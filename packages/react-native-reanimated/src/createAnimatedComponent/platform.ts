'use strict';
import type { StyleProps } from '../commonTypes';
import type { ViewDescriptorsSet } from '../ViewDescriptorsSet';

/**
 * Web resolves pseudo selectors with plain CSS, so no element has to become a
 * touch target for them.
 */
export const svgHitTestResponder: (() => boolean) | undefined = undefined;

export function getDisplayedStyle(
  initialStyle: StyleProps,
  _viewDescriptors: ViewDescriptorsSet
): StyleProps {
  return initialStyle;
}
