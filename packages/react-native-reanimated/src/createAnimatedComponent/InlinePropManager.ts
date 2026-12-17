'use strict';
import { isValidElement } from 'react';

import type { UnknownRecord } from '../common';
import { IS_WEB } from '../common';
import type { SharedValue, StyleProps } from '../commonTypes';
import { getStaticFeatureFlag } from '../featureFlags';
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

const USE_ANIMATION_BACKEND = getStaticFeatureFlag('USE_ANIMATION_BACKEND');

/** First-render values of inline shared values, by the style key they drive. */
export type InitialInlineValues = Record<
  string,
  WeakMap<SharedValue<unknown>, unknown>
>;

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
  inlineStyleEntries: Record<string, unknown>;
} {
  const inlineStyleProps: Record<string, unknown> = {};
  const inlineTopLevelProps: Record<string, unknown> = {};
  const inlineStyleEntries: Record<string, unknown> = {};
  const overriddenProps = IS_WEB ? {} : getPlainAnimatedProps(props);

  for (const key in props) {
    const value = props[key];
    if (key === 'style') {
      const styles = flattenArray<StyleProps>(props.style ?? []);
      styles.forEach((style, index) => {
        if (!style) {
          return;
        }
        if (__DEV__ && '_requiresAnimatedComponent' in style) {
          return;
        }
        for (const [styleKey, styleValue] of Object.entries(style)) {
          if (isSharedValue(styleValue)) {
            inlineStyleProps[styleKey] = styleValue;
            inlineStyleEntries[`${index}:${styleKey}`] = styleValue;
          } else if (
            styleKey === 'transform' &&
            isInlineStyleTransform(styleValue)
          ) {
            inlineStyleProps[styleKey] = styleValue;
            inlineStyleEntries[`${index}:${styleKey}`] = styleValue;
          }
        }
      });
    } else if (isSharedValue(value) && overriddenProps[key] === undefined) {
      inlineTopLevelProps[key] = value;
    }
  }

  return { inlineStyleProps, inlineTopLevelProps, inlineStyleEntries };
}

function getPlainAnimatedProps(
  props: AnimatedComponentProps<Record<string, unknown>>
): UnknownRecord {
  const plainProps: UnknownRecord = {};
  for (const entry of flattenArray<UnknownRecord>(props.animatedProps ?? [])) {
    if (entry && !entry.viewDescriptors) {
      assignRenderedValues(plainProps, entry);
    }
  }
  return plainProps;
}

function getAnimatedHandles(
  props: AnimatedComponentProps<Record<string, unknown>>
): AnimatedStyleHandle[] {
  return [
    ...flattenArray<StyleProps>(props.style ?? []),
    ...flattenArray<UnknownRecord>(props.animatedProps ?? []),
  ].filter((entry) => entry?.viewDescriptors) as AnimatedStyleHandle[];
}

/**
 * Keys that animated style and animated props handles render on their first
 * render. A static value must not be written over the value they drive.
 */
function getAnimatedKeys(handles: AnimatedStyleHandle[]): Set<string> {
  const animatedKeys = new Set<string>();
  for (const handle of handles) {
    for (const key in handle.initial.value) {
      animatedKeys.add(key);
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
  return selectedProps;
}

/** Functions, React elements and class instances stay with React. */
function isWritableProp(key: string, value: unknown): boolean {
  if (key === 'children') {
    return isWritablePrimitive(value);
  }
  return value !== null && isPlainData(value);
}

function isWritablePrimitive(value: unknown): boolean {
  return (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function isPlainData(value: unknown, ancestors: object[] = []): boolean {
  if (value === null || value === undefined || isWritablePrimitive(value)) {
    return true;
  }
  if (
    typeof value !== 'object' ||
    isValidElement(value) ||
    isSharedValue(value) ||
    ancestors.includes(value)
  ) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return (
    (Array.isArray(value) ||
      prototype === null ||
      prototype === Object.prototype) &&
    Object.values(value).every((item) =>
      isPlainData(item, [...ancestors, value])
    )
  );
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
 * The values follow their shared values, because a style entry can move. A
 * shared value without one takes over what its style entry rendered before.
 */
export function getInlineStyle(
  style: Record<string, unknown>,
  initialInlineStyle: Record<string, unknown>,
  initialInlineValues: InitialInlineValues,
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
    const initialValues = (initialInlineValues[key] ??= new WeakMap());
    const sharedValues = getSharedValues(styleValue);
    if (isFirstRender) {
      initialInlineStyle[key] = getInlinePropsUpdate(styleValue);
      for (const sharedValue of sharedValues) {
        initialValues.set(sharedValue, sharedValue.value);
      }
    }
    if (sharedValues.every((sharedValue) => initialValues.has(sharedValue))) {
      newStyle[key] = resolveInitialValues(styleValue, initialValues);
    } else if (key in initialInlineStyle) {
      newStyle[key] = initialInlineStyle[key];
      if (isSharedValue(styleValue)) {
        initialValues.set(styleValue, initialInlineStyle[key]);
      }
    }
  }
  return newStyle;
}

function getSharedValues(styleValue: unknown): SharedValue<unknown>[] {
  if (isSharedValue(styleValue)) {
    return [styleValue];
  }
  if (styleValue && typeof styleValue === 'object') {
    return Object.values(styleValue).flatMap(getSharedValues);
  }
  return [];
}

function resolveInitialValues(
  styleValue: unknown,
  initialValues: WeakMap<SharedValue<unknown>, unknown>
): unknown {
  if (isSharedValue(styleValue)) {
    return initialValues.get(styleValue);
  }
  if (Array.isArray(styleValue)) {
    return styleValue.map((item) => resolveInitialValues(item, initialValues));
  }
  if (styleValue && typeof styleValue === 'object') {
    return Object.fromEntries(
      Object.entries(styleValue).map(([key, value]) => [
        key,
        resolveInitialValues(value, initialValues),
      ])
    );
  }
  return styleValue;
}

export class InlinePropManager implements IInlinePropManager {
  _inlinePropsViewDescriptors: ViewDescriptorsSet | null = null;
  _inlinePropsMapperId: number | null = null;
  _inlineStyleProps: UnknownRecord = {};
  _inlineTopLevelProps: UnknownRecord = {};
  _inlineStyleEntries: UnknownRecord = {};

  public attachInlineProps(
    animatedComponent: AnimatedComponentTypeInternal,
    viewInfo: ViewInfo
  ) {
    const { inlineStyleProps, inlineTopLevelProps, inlineStyleEntries } =
      extractSharedValuesMapFromProps(animatedComponent.props);
    const hasChanged =
      inlinePropsHasChanged(inlineStyleProps, this._inlineStyleProps) ||
      inlinePropsHasChanged(inlineTopLevelProps, this._inlineTopLevelProps) ||
      // React compares style arrays by index, so after entries move it sends
      // their first-render values again, over the current ones.
      (USE_ANIMATION_BACKEND &&
        !IS_WEB &&
        inlinePropsHasChanged(inlineStyleEntries, this._inlineStyleEntries));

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
      this._inlineStyleEntries = inlineStyleEntries;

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
    const animatedHandles = getAnimatedHandles(animatedComponent.props);
    const animatedKeys = getAnimatedKeys(animatedHandles);
    const animatedStates = animatedHandles.map(
      ({ remoteState }) => remoteState
    );
    const styleReplacements = getStaticReplacements(
      this._inlineStyleProps,
      inlineStyleProps,
      getStaticStyle(animatedComponent.props),
      animatedKeys
    );
    if (styleReplacements) {
      updatePropsOnUI(
        viewDescriptors,
        styleReplacements as StyleProps,
        false,
        animatedStates
      );
    }
    const topLevelPropReplacements = getStaticReplacements(
      this._inlineTopLevelProps,
      inlineTopLevelProps,
      getStaticTopLevelProps(animatedComponent.props),
      animatedKeys
    );
    for (const key in topLevelPropReplacements) {
      if (!isWritableProp(key, topLevelPropReplacements[key])) {
        delete topLevelPropReplacements[key];
      }
    }
    if (topLevelPropReplacements) {
      updatePropsOnUI(
        viewDescriptors,
        topLevelPropReplacements,
        true,
        animatedStates
      );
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
    this._inlineStyleEntries = {};
  }
}
