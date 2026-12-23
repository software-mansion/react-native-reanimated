'use strict';
import type { Component, Ref, RefObject } from 'react';

import type {
  AnimatedStyle,
  EntryExitAnimationFunction,
  ILayoutAnimationBuilder,
  ShadowNodeFamilyHandle,
  ShadowNodeWrapper,
  SharedValue,
  StyleProps,
  StyleUpdaterContainer,
} from '../commonTypes';
import type { SkipEnteringContext } from '../component/LayoutAnimationConfig';
import type { BaseAnimationBuilder } from '../layoutReanimation';
import type { ReanimatedKeyframe } from '../layoutReanimation/animationBuilder/Keyframe';
import type { SharedTransition } from '../layoutReanimation/SharedTransition';
import type { ViewDescriptorsSet } from '../ViewDescriptorsSet';

export interface AnimatedProps extends Record<string, unknown> {
  viewDescriptors?: ViewDescriptorsSet;
  initial?: SharedValue<StyleProps>;
  styleUpdaterContainer?: StyleUpdaterContainer;
}

export type AnimatableDOMElement = HTMLElement | SVGElement;

export interface ViewInfo {
  viewTag: number | AnimatedComponentRef | HTMLElement | null;
  shadowNodeWrapper: ShadowNodeWrapper | null;
  shadowNodeFamilyHandle?: ShadowNodeFamilyHandle;
  // The React Native view class name for the host component
  // (e.g. "RCTText" for Text). See getViewInfo.ts for the full naming
  // convention used in CSS.
  reactViewName?: string | undefined;
  DOMElement?: AnimatableDOMElement | null;
}

export interface IInlinePropManager {
  attachInlineProps(
    animatedComponent: React.Component<unknown, unknown>,
    viewInfo: ViewInfo
  ): void;
  detachInlineProps(): void;
}

export type AnimatedComponentTypeInternal = Component &
  IAnimatedComponentInternal;

// eslint-disable-next-line @typescript-eslint/no-redundant-type-constituents, @typescript-eslint/no-explicit-any
export type PropUpdates = StyleProps | AnimatedStyle<any>;

export interface IPropsFilter {
  filterNonAnimatedProps: (
    component: AnimatedComponentTypeInternal
  ) => Record<string, unknown>;
}

export type JSPropsOperation = {
  tag: number;
  updates: StyleProps;
};

export interface IJSPropsUpdater {
  registerComponent(
    animatedComponent: AnimatedComponentTypeInternal,
    jsProps: string[]
  ): void;
  unregisterComponent(animatedComponent: AnimatedComponentTypeInternal): void;
  updateProps(operations: JSPropsOperation[]): void;
}

export interface INativeEventsManager {
  attachEvents(): void;
  detachEvents(): void;
  updateEvents(prevProps?: AnimatedComponentProps<InitialComponentProps>): void;
}

export type LayoutAnimationStaticContext = {
  presetName: string;
};

export type AnimatedComponentProps<
  P extends Record<string, unknown> = Record<string, unknown>,
> = P & {
  ref?: Ref<Component>;
  style?: NestedArray<StyleProps>;
  animatedProps?: NestedArray<Partial<AnimatedComponentProps<AnimatedProps>>>;
  jestAnimatedValues?: RefObject<AnimatedProps>;
  animatedStyle?: StyleProps;
  /**
   * Gives the view a tag for a shared element transition. When the active
   * `SharedTransitionBoundary` changes, Reanimated moves the view to the place
   * of the view with the same tag in the new boundary.
   *
   * A `sharedTransitionTag` alone does nothing. The two views must be in two
   * different boundaries, most often one boundary around each screen.
   *
   * @see https://docs.swmansion.com/react-native-reanimated/docs/shared-element-transitions/shared-transition-props
   * @see https://docs.swmansion.com/react-native-reanimated/docs/shared-element-transitions/screens-and-boundaries
   */
  sharedTransitionTag?: string;
  sharedTransitionStyle?: SharedTransition & LayoutAnimationStaticContext;
  layout?: (
    | BaseAnimationBuilder
    | ILayoutAnimationBuilder
    | typeof BaseAnimationBuilder
  ) &
    LayoutAnimationStaticContext;
  entering?: (
    | BaseAnimationBuilder
    | typeof BaseAnimationBuilder
    | EntryExitAnimationFunction
    | ReanimatedKeyframe
  ) &
    LayoutAnimationStaticContext;
  exiting?: (
    | BaseAnimationBuilder
    | typeof BaseAnimationBuilder
    | EntryExitAnimationFunction
    | ReanimatedKeyframe
  ) &
    LayoutAnimationStaticContext;
};

export type LayoutAnimationOrBuilder = (
  | BaseAnimationBuilder
  | typeof BaseAnimationBuilder
  | EntryExitAnimationFunction
  | ReanimatedKeyframe
  | ILayoutAnimationBuilder
) &
  LayoutAnimationStaticContext;

export interface AnimatedComponentRef extends Component {
  setNativeProps?: (props: Record<string, unknown>) => void;
  getScrollableNode?: () => AnimatedComponentRef;
  getAnimatableRef?: () => AnimatedComponentRef;
  // Case for SVG components on Web
  elementRef?: React.RefObject<HTMLElement>;
}

export type Options<P> = {
  setNativeProps?: ((ref: AnimatedComponentRef, props: P) => void) | undefined;
  jsProps?: string[] | undefined;
};

export interface IAnimatedComponentInternalBase {
  ChildComponent: AnyComponent;
  _componentRef: AnimatedComponentRef | HTMLElement | null;
  _viewInfo?: ViewInfo | undefined;

  /**
   * Re-resolves `getAnimatableRef()` of the wrapped component so event
   * registration follows the host instance it currently points at.
   */
  _refreshComponentRef: () => void;

  /**
   * Resolves the tag of the host view backing this component. Used for Layout
   * Animations, Animated Styles and event registration.
   */
  getComponentViewTag: () => number;
}

export interface IAnimatedComponentInternal extends IAnimatedComponentInternalBase {
  _animatedStyles: StyleProps[];
  _prevAnimatedStyles: StyleProps[];
  _animatedProps: Partial<AnimatedComponentProps<AnimatedProps>>[];
  _prevAnimatedProps: Partial<AnimatedComponentProps<AnimatedProps>>[];
  _isFirstRender: boolean;
  jestInlineStyle: NestedArray<StyleProps> | undefined;
  jestAnimatedStyle: { value: StyleProps };
  jestAnimatedProps: { value: AnimatedProps };
  _InlinePropManager: IInlinePropManager;
  _PropsFilter: IPropsFilter;
  /** Doesn't exist on web. */
  _NativeEventsManager?: INativeEventsManager;
  context: React.ContextType<typeof SkipEnteringContext>;
  setNativeProps: (props: StyleProps) => void;
  _syncStylePropsBackToReact: (props: StyleProps, style: StyleProps) => void;
}

export type NestedArray<T> = T | NestedArray<T>[];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyComponent = React.ComponentType<any>;

export interface InitialComponentProps extends Record<string, unknown> {
  ref?: Ref<Component>;
  collapsable?: boolean;
}

export type ManagedAnimatedComponent = React.Component<
  AnimatedComponentProps<InitialComponentProps>
> &
  IAnimatedComponentInternal;
