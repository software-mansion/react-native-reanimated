'use strict';
import type { UnknownRecord } from '../common';
import { IS_WEB } from '../common';
import type { StyleProps } from '../commonTypes';
import type { AnimatedStyleHandle } from '../hook/commonTypes';
import { isSharedValue } from '../isSharedValue';
import { startMapper, stopMapper } from '../mappers';
import { updateProps, updatePropsOnUI } from '../updateProps';
import type { ViewDescriptorsSet } from '../ViewDescriptorsSet';
import { makeViewDescriptorsSet } from '../ViewDescriptorsSet';
import type {
  AnimatedComponentProps,
  AnimatedComponentTypeInternal,
  IInlinePropManager,
  ViewInfo,
} from './commonTypes';
import { assignRenderedValues, flattenArray, normalizeTextProp } from './utils';

function isInlineStyleTransform(transform: unknown): boolean {
  if (!Array.isArray(transform)) {
    return false;
  }

  return transform.some((t: Record<string, unknown>) => hasInlineStyles(t));
}

function inlinePropsHasChanged(
  props1: UnknownRecord,
  props2: UnknownRecord
): boolean {
  if (Object.keys(props1).length !== Object.keys(props2).length) {
    return true;
  }

  for (const key of Object.keys(props1)) {
    if (props1[key] !== props2[key]) {
      return true;
    }
  }

  return false;
}

function getInlinePropsUpdate(styleValue: unknown): unknown {
  'worklet';
  if (isSharedValue(styleValue)) {
    return styleValue.value;
  }
  if (Array.isArray(styleValue)) {
    return styleValue.map(getInlinePropsUpdate);
  }
  if (styleValue && typeof styleValue === 'object') {
    const update: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(styleValue)) {
      update[key] = getInlinePropsUpdate(value);
    }
    return update;
  }
  return styleValue;
}

function extractSharedValuesMapFromProps(
  props: AnimatedComponentProps<
    Record<string, unknown> /* Initial component props */
  >
): {
  inlineStyleProps: Record<string, unknown>;
  inlineTopLevelProps: Record<string, unknown>;
} {
  const inlineStyleProps: Record<string, unknown> = {};
  const inlineTopLevelProps: Record<string, unknown> = {};

  for (const key in props) {
    const value = props[key];
    if (key === 'style') {
      const styles = flattenArray<StyleProps>(props.style ?? []);
      styles.forEach((style) => {
        if (!style) {
          return;
        }
        if (__DEV__ && '_requiresAnimatedComponent' in style) {
          return;
        }
        for (const [styleKey, styleValue] of Object.entries(style)) {
          if (isSharedValue(styleValue)) {
            inlineStyleProps[styleKey] = styleValue;
          } else if (
            styleKey === 'transform' &&
            isInlineStyleTransform(styleValue)
          ) {
            inlineStyleProps[styleKey] = styleValue;
          }
        }
      });
    } else if (isSharedValue(value)) {
      inlineTopLevelProps[key] = value;
    }
  }

  return { inlineStyleProps, inlineTopLevelProps };
}

/**
 * Keys that animated style and animated props handles render on their first
 * render. A static value must not be written over the value they drive.
 */
function getAnimatedKeys(
  props: AnimatedComponentProps<Record<string, unknown>>
): Set<string> {
  const animatedKeys = new Set<string>();
  for (const entry of [
    ...flattenArray<StyleProps>(props.style ?? []),
    ...flattenArray<UnknownRecord>(props.animatedProps ?? []),
  ]) {
    if (entry?.viewDescriptors) {
      for (const key in (entry as AnimatedStyleHandle).initial.value) {
        animatedKeys.add(key);
      }
    }
  }
  return animatedKeys;
}

function getStaticStyle(
  props: AnimatedComponentProps<Record<string, unknown>>
): UnknownRecord {
  // `PropsFilter` renders a plain `animatedProps` style in place of `style`.
  let style = props.style;
  for (const entry of flattenArray<UnknownRecord>(props.animatedProps ?? [])) {
    if (entry && 'style' in entry) {
      style = entry.style as typeof style;
    }
  }
  const staticStyle: UnknownRecord = {};
  for (const entry of flattenArray<StyleProps>(style ?? [])) {
    if (entry && !entry.viewDescriptors) {
      assignRenderedValues(staticStyle, entry);
    }
  }
  return staticStyle;
}

function getStaticTopLevelProps(
  props: AnimatedComponentProps<Record<string, unknown>>
): UnknownRecord {
  const selectedProps: UnknownRecord = { ...props };
  for (const entry of flattenArray<UnknownRecord>(props.animatedProps ?? [])) {
    if (entry) {
      assignRenderedValues(selectedProps, entry);
    }
  }
  const staticProps: UnknownRecord = {};
  for (const key in selectedProps) {
    const value = selectedProps[key];
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      staticProps[key] = value;
    }
  }
  return staticProps;
}

/**
 * A static value that replaces an inline shared value does not reach the view
 * through React: with the animation backend React skips a value that equals the
 * cached first-render value, and without it the last value the shared value
 * wrote overrides it. So it has to be written like an animated value.
 */
function getStaticReplacements(
  previousInlineProps: UnknownRecord,
  inlineProps: UnknownRecord,
  staticProps: UnknownRecord,
  animatedKeys: Set<string>
): UnknownRecord | null {
  let replacements: UnknownRecord | null = null;
  for (const key in previousInlineProps) {
    if (
      !(key in inlineProps) &&
      !animatedKeys.has(key) &&
      staticProps[key] !== undefined
    ) {
      replacements ??= {};
      replacements[key] = staticProps[key];
    }
  }
  return replacements;
}

export function hasInlineStyles(style: StyleProps): boolean {
  if (!style) {
    return false;
  }
  return Object.keys(style).some((key) => {
    const styleValue = style[key];
    return (
      isSharedValue(styleValue) ||
      (key === 'transform' && isInlineStyleTransform(styleValue))
    );
  });
}

/**
 * Renders the first-render values of inline shared values on every render, so
 * React never sends a change or a removal over the values the UI thread wrote.
 */
export function getInlineStyle(
  style: Record<string, unknown>,
  initialInlineStyle: Record<string, unknown>,
  isFirstRender: boolean
) {
  const newStyle: StyleProps = {};
  for (const [key, styleValue] of Object.entries(style)) {
    if (
      !isSharedValue(styleValue) &&
      !(key === 'transform' && isInlineStyleTransform(styleValue))
    ) {
      newStyle[key] = isFirstRender
        ? getInlinePropsUpdate(styleValue)
        : styleValue;
      continue;
    }
    if (isFirstRender) {
      initialInlineStyle[key] = getInlinePropsUpdate(styleValue);
    }
    if (key in initialInlineStyle) {
      newStyle[key] = initialInlineStyle[key];
    }
  }
  return newStyle;
}

export class InlinePropManager implements IInlinePropManager {
  _inlinePropsViewDescriptors: ViewDescriptorsSet | null = null;
  _inlinePropsMapperId: number | null = null;
  _inlineStyleProps: UnknownRecord = {};
  _inlineTopLevelProps: UnknownRecord = {};

  public attachInlineProps(
    animatedComponent: AnimatedComponentTypeInternal,
    viewInfo: ViewInfo
  ) {
    const { inlineStyleProps, inlineTopLevelProps } =
      extractSharedValuesMapFromProps(animatedComponent.props);
    const hasChanged =
      inlinePropsHasChanged(inlineStyleProps, this._inlineStyleProps) ||
      inlinePropsHasChanged(inlineTopLevelProps, this._inlineTopLevelProps);

    if (hasChanged) {
      if (!this._inlinePropsViewDescriptors) {
        this._inlinePropsViewDescriptors = makeViewDescriptorsSet();

        const { viewTag, shadowNodeWrapper } = viewInfo;

        this._inlinePropsViewDescriptors.add({
          tag: viewTag as number,
          shadowNodeWrapper: shadowNodeWrapper!,
        });
      }
      const shareableViewDescriptors =
        this._inlinePropsViewDescriptors.shareableViewDescriptors;

      const hasInlineStyleProps = Object.keys(inlineStyleProps).length > 0;
      const hasInlineTopLevelProps =
        Object.keys(inlineTopLevelProps).length > 0;
      const hasInlineProps = hasInlineStyleProps || hasInlineTopLevelProps;
      const isText = animatedComponent.ChildComponent.displayName === 'Text';
      const updaterFunction = () => {
        'worklet';
        if (hasInlineStyleProps) {
          updateProps(
            shareableViewDescriptors,
            getInlinePropsUpdate(inlineStyleProps) as StyleProps
          );
        }
        if (hasInlineTopLevelProps) {
          // Shared values passed directly as top-level props are animated
          // props, not styles — process them like `useAnimatedProps` updates
          // (in particular, don't run them through the style props builder,
          // which drops non-style keys).
          const update = getInlinePropsUpdate(
            inlineTopLevelProps
          ) as StyleProps;
          if (isText && 'children' in update) {
            update.children = normalizeTextProp(update.children);
          }
          updateProps(shareableViewDescriptors, update, true);
        }
      };
      if (!IS_WEB) {
        this._writeStaticReplacements(
          animatedComponent,
          shareableViewDescriptors,
          inlineStyleProps,
          inlineTopLevelProps
        );
      }
      this._inlineStyleProps = inlineStyleProps;
      this._inlineTopLevelProps = inlineTopLevelProps;

      if (this._inlinePropsMapperId) {
        stopMapper(this._inlinePropsMapperId);
      }
      this._inlinePropsMapperId = null;
      if (hasInlineProps) {
        this._inlinePropsMapperId = startMapper(updaterFunction, [
          inlineStyleProps,
          inlineTopLevelProps,
        ]);
      }
    }
  }

  private _writeStaticReplacements(
    animatedComponent: AnimatedComponentTypeInternal,
    viewDescriptors: ViewDescriptorsSet['shareableViewDescriptors'],
    inlineStyleProps: UnknownRecord,
    inlineTopLevelProps: UnknownRecord
  ) {
    const animatedKeys = getAnimatedKeys(animatedComponent.props);
    const styleReplacements = getStaticReplacements(
      this._inlineStyleProps,
      inlineStyleProps,
      getStaticStyle(animatedComponent.props),
      animatedKeys
    );
    if (styleReplacements) {
      updatePropsOnUI(viewDescriptors, styleReplacements as StyleProps);
    }
    const topLevelPropReplacements = getStaticReplacements(
      this._inlineTopLevelProps,
      inlineTopLevelProps,
      getStaticTopLevelProps(animatedComponent.props),
      animatedKeys
    );
    if (topLevelPropReplacements) {
      updatePropsOnUI(viewDescriptors, topLevelPropReplacements, true);
    }
  }

  public detachInlineProps() {
    if (this._inlinePropsMapperId) {
      stopMapper(this._inlinePropsMapperId);
      this._inlinePropsMapperId = null;
    }
    this._inlinePropsViewDescriptors = null;
    this._inlineStyleProps = {};
    this._inlineTopLevelProps = {};
  }
}
