'use strict';
import { ColorProperties } from '../Colors';
import { unprocessColor } from '../common/style/processors/colors';
import type { StyleProps } from '../commonTypes';
import { ReanimatedModule } from '../ReanimatedModule';
import type { ViewDescriptorsSet } from '../ViewDescriptorsSet';

/**
 * React-native-svg hit-tests a shape only once a responder prop marked it
 * responsible, and accepts any truthy one. Returning false makes the shape
 * hit-testable without ever claiming the responder from its ancestors.
 */
export const svgHitTestResponder: (() => boolean) | undefined = () => false;

export function getDisplayedStyle(
  initialStyle: StyleProps,
  { getFirstTag }: ViewDescriptorsSet
): StyleProps {
  const viewTag = getFirstTag();
  const displayedProps =
    viewTag !== undefined && ReanimatedModule.getAnimatedProps(viewTag);
  if (!displayedProps) {
    return initialStyle;
  }
  const style = { ...initialStyle };
  for (const key in style) {
    if (style[key] !== undefined) {
      style[key] = toReactValue(key, displayedProps[key]) ?? style[key];
    }
  }
  return style;
}

function toReactValue(key: string, value: unknown) {
  if (typeof value === 'number' && ColorProperties.includes(key)) {
    return unprocessColor(value);
  }
  const isSameInReact =
    typeof value === 'number' ||
    typeof value === 'string' ||
    (key === 'transform' && Array.isArray(value));
  return isSameInReact ? value : undefined;
}
