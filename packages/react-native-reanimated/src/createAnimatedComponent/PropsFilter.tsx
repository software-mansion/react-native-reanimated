'use strict';

import { Text } from 'react-native';

import { initialUpdaterRun } from '../animation';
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
import type { InitialInlineValues } from './InlinePropManager';
import { getInlineStyle, hasInlineStyles } from './InlinePropManager';
import { svgHitTestResponder } from './platform';
import {
  assignRenderedValues,
  flattenArray,
  has,
  normalizeTextProp,
} from './utils';

const USE_ANIMATION_BACKEND = getStaticFeatureFlag('USE_ANIMATION_BACKEND');

function dummyListener() {
  // empty listener we use to assign to listener properties for which animated
  // event is used.
}

export class PropsFilter implements IPropsFilter {
  private _initialPropsMap = new Map<AnimatedStyleHandle, StyleProps>();
  private _initialInlineStyles: Record<string, unknown>[] = [];
  private _initialInlineValues: InitialInlineValues = {};
  private _initialInlineProps: Record<string, unknown> = {};

  public filterNonAnimatedProps(
    component: AnimatedComponentTypeInternal
  ): Record<string, unknown> {
    const inputProps =
      component.props as AnimatedComponentProps<InitialComponentProps>;
    const props: Record<string, unknown> = {};
    let hasPseudoSelectors = false;
    // React Native clears the values the animation backend wrote after each
    // React commit, so inline shared values keep their first-render values on
    // every render. Without the backend they render only on the first render,
    // except for the text of a Text: React replaces the RawText when this
    // string changes, and the replacement loses the text the UI thread wrote.
    const rendersText = component.ChildComponent.displayName === 'Text';
    const initialInlineProps = this._initialInlineProps;

    for (const key in inputProps) {
      const value = inputProps[key];
      if (key === 'style') {
        const styleProp = inputProps.style;
        const styles = flattenArray<StyleProps>(styleProp ?? []);

        const processedStyle: StyleProps[] = styles.map((style, index) => {
          if (style?.viewDescriptors) {
            const handle = style as AnimatedStyleHandle;

            if (component._isFirstRender) {
              this._initialPropsMap.set(handle, {
                ...handle.initial.value,
                ...initialUpdaterRun(handle.initial.updater),
              } as StyleProps);
            }

            return this._initialPropsMap.get(handle) ?? {};
          } else if (hasInlineStyles(style)) {
            return getInlineStyle(
              style,
              USE_ANIMATION_BACKEND
                ? (this._initialInlineStyles[index] ??= {})
                : {},
              USE_ANIMATION_BACKEND ? this._initialInlineValues : {},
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
        if (
          key in initialInlineProps &&
          (component._isFirstRender ||
            USE_ANIMATION_BACKEND ||
            (rendersText && key === 'children'))
        ) {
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
        } else {
          const { children } = props;
          if (assignRenderedValues(props, animatedProps)) {
            hasPseudoSelectors = true;
          }
          if (rendersText && props.children === undefined) {
            props.children = children;
          }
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
