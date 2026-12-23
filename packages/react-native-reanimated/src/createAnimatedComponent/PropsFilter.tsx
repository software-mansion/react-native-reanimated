'use strict';

import { Text } from 'react-native';

import { initialUpdaterRun } from '../animation';
import { IN_STYLE_UPDATER } from '../animation/utilCommon';
import { IS_WEB } from '../common';
import type { StyleProps } from '../commonTypes';
import { getStaticFeatureFlag } from '../featureFlags';
import type { AnimatedStyleHandle } from '../hook/commonTypes';
import { isSharedValue } from '../isSharedValue';
import { WorkletEventHandler } from '../WorkletEventHandler';
import type {
  AnimatedComponentProps,
  AnimatedComponentTypeInternal,
  AnimatedProps,
  InitialComponentProps,
  IPropsFilter,
} from './commonTypes';
import { getInlineStyle, hasInlineStyles } from './InlinePropManager';
import { getDisplayedStyle, svgHitTestResponder } from './platform';
import {
  assignRenderedValues,
  flattenArray,
  has,
  normalizeTextProp,
} from './utils';

const USE_ANIMATION_BACKEND = getStaticFeatureFlag('USE_ANIMATION_BACKEND');
const KEEP_FIRST_RENDER_INLINE_STYLES = IS_WEB || USE_ANIMATION_BACKEND;

function dummyListener() {
  // empty listener we use to assign to listener properties for which animated
  // event is used.
}

export class PropsFilter implements IPropsFilter {
  private _initialPropsMap = new Map<AnimatedStyleHandle, StyleProps>();
  private _initialInlineStyles: Record<string, unknown>[] = [];
  private _initialInlineProps: Record<string, unknown> = {};

  public filterNonAnimatedProps(
    component: AnimatedComponentTypeInternal
  ): Record<string, unknown> {
    const inputProps =
      component.props as AnimatedComponentProps<InitialComponentProps>;
    const props: Record<string, unknown> = {};
    let hasPseudoSelectors = false;
    // A changed rendered value would make React write over the value a shared
    // value wrote: on web React writes to the DOM, and React Native clears the
    // animation backend's values after each commit. The old native path
    // reapplies those values in its commit hook. On web only styles keep their
    // first-render values, because a top-level value React skips would have to
    // be written back without React DOM's attribute rules.
    const initialInlineProps = USE_ANIMATION_BACKEND
      ? this._initialInlineProps
      : {};

    for (const key in inputProps) {
      const value = inputProps[key];
      if (key === 'style') {
        const styleProp = inputProps.style;
        const styles = flattenArray<StyleProps>(styleProp ?? []);

        const processedStyle: StyleProps[] = styles.map((style, index) => {
          if (style?.viewDescriptors) {
            const handle = style as AnimatedStyleHandle;

            if (component._isFirstRender) {
              this._initialPropsMap.set(handle, getInitialStyle(handle));
            }

            return this._initialPropsMap.get(handle) ?? {};
          } else if (hasInlineStyles(style)) {
            return getInlineStyle(
              style,
              KEEP_FIRST_RENDER_INLINE_STYLES
                ? (this._initialInlineStyles[index] ??= {})
                : {},
              component._isFirstRender
            );
          } else {
            return style;
          }
        });
        // keep styles as they were passed by the user
        // it will help other libs to interpret styles correctly
        props[key] = processedStyle;
      } else if (key === 'animatedProps') {
        // Handled in a second pass after this loop so that animatedProps
        // values always take precedence over inline props with the same key,
        // regardless of JSX attribute order.
        continue;
      } else if (
        has('workletEventHandler', value) &&
        value.workletEventHandler instanceof WorkletEventHandler
      ) {
        if (value.workletEventHandler.eventNames.length > 0) {
          value.workletEventHandler.eventNames.forEach((eventName) => {
            props[eventName] = has('listeners', value.workletEventHandler)
              ? (
                  value.workletEventHandler.listeners as Record<string, unknown>
                )[eventName]
              : dummyListener;
          });
        } else {
          props[key] = dummyListener;
        }
      } else if (isSharedValue(value)) {
        if (component._isFirstRender) {
          initialInlineProps[key] = value.value;
        }
        if (key in initialInlineProps) {
          props[key] = initialInlineProps[key];
        }
      } else {
        props[key] = value;
      }
    }

    // Second pass: apply animatedProps last so it always wins over inline
    // props that share a key. This makes the precedence deterministic and
    // independent of the order in which attributes were written in JSX.
    const animatedPropsProp = inputProps.animatedProps;
    if (animatedPropsProp) {
      const animatedPropsArray =
        flattenArray<Partial<AnimatedComponentProps<AnimatedProps>>>(
          animatedPropsProp
        );

      animatedPropsArray.forEach((animatedProps) => {
        if (!animatedProps) {
          return;
        }
        if (animatedProps.viewDescriptors && animatedProps.initial) {
          const initialValue = animatedProps.initial.value;
          const isText = component.ChildComponent === Text;
          for (const initialValueKey in initialValue) {
            const value = initialValue[initialValueKey];
            if (isText && initialValueKey === 'children') {
              if (value === undefined) {
                continue;
              }
              if (value === null) {
                props.children = normalizeTextProp(value);
                continue;
              }
            }
            props[initialValueKey] = value;
          }
        } else if (assignRenderedValues(props, animatedProps)) {
          hasPseudoSelectors = true;
        }
      });
    }

    if (
      svgHitTestResponder &&
      hasPseudoSelectors &&
      !props.onStartShouldSetResponder
    ) {
      props.onStartShouldSetResponder = svgHitTestResponder;
    }

    return props;
  }
}

function getInitialStyle(handle: AnimatedStyleHandle): StyleProps {
  const style = initialUpdaterRun(handle.initial.updater) as StyleProps;
  return {
    ...handle.initial.value,
    ...(IN_STYLE_UPDATER.hasAnimation
      ? getDisplayedStyle(style, handle.viewDescriptors)
      : style),
  } as StyleProps;
}
