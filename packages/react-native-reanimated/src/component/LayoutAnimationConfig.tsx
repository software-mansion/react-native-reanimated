'use strict';
import type { ReactNode, Ref, RefCallback } from 'react';
import {
  Children,
  cloneElement,
  Component,
  createContext,
  Fragment,
  isValidElement,
  useEffect,
  useRef,
} from 'react';

import { IS_WEB } from '../common';
import { setShouldAnimateExitingForTag } from '../core';
import type { InstanceWithViewTag } from '../createAnimatedComponent/getViewInfo';
import { getViewTagFromInstance } from '../createAnimatedComponent/getViewInfo';
import { findNodeHandle } from '../platformFunctions/findNodeHandle';
import { mergeRefs } from '../reactUtils';

export const SkipEnteringContext =
  createContext<React.RefObject<boolean> | null>(null);

// Web only. Tells whether a `LayoutAnimationConfig` with `skipExiting` above
// the component is being unmounted. It unmounts before its descendants, so they
// can check this when they unmount.
export const SkipExitingContext = createContext<(() => boolean) | null>(null);

// skipEntering - don't animate entering of children on wrapper mount
// skipExiting - don't animate exiting of children on wrapper unmount
interface LayoutAnimationConfigProps {
  skipEntering?: boolean | undefined;
  skipExiting?: boolean | undefined;
  children: ReactNode;
}

function SkipEntering(props: { shouldSkip: boolean; children: ReactNode }) {
  const skipValueRef = useRef(props.shouldSkip);

  useEffect(() => {
    skipValueRef.current = false;
  }, [skipValueRef]);

  return (
    <SkipEnteringContext value={skipValueRef}>
      {props.children}
    </SkipEnteringContext>
  );
}

// skipExiting (unlike skipEntering) cannot be done by conditionally
// configuring the animation in `createAnimatedComponent`, since at this stage
// we don't know if the wrapper is going to be unmounted or not.
// That's why we need to pass the skipExiting flag to the native side
// when the wrapper is unmounted to prevent the animation.
// Since `ReactNode` can be a list of nodes, we wrap every child with our wrapper
// so we are able to access its tag with `findNodeHandle`.
/**
 * A component that lets you skip entering and exiting animations.
 *
 * @param skipEntering - A boolean indicating whether children's entering
 *   animations should be skipped when `LayoutAnimationConfig` is mounted.
 * @param skipExiting - A boolean indicating whether children's exiting
 *   animations should be skipped when LayoutAnimationConfig is unmounted.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/layout-animations/layout-animation-config/
 */
export class LayoutAnimationConfig extends Component<LayoutAnimationConfigProps> {
  static contextType = SkipExitingContext;
  context!: React.ContextType<typeof SkipExitingContext>;
  _childInstance: InstanceWithViewTag | null = null;
  _isUnmountingWithSkipExiting = false;
  _shouldSkipExiting = () =>
    this._isUnmountingWithSkipExiting || (this.context?.() ?? false);
  _mergedRef?: RefCallback<InstanceWithViewTag>;
  _mergedRefSource?: Ref<InstanceWithViewTag> | undefined;

  _setChildInstance = (instance: InstanceWithViewTag | null) => {
    this._childInstance = instance;
  };

  _getMergedRef(childRef: Ref<InstanceWithViewTag> | undefined) {
    if (!this._mergedRef || this._mergedRefSource !== childRef) {
      this._mergedRefSource = childRef;
      this._mergedRef = mergeRefs(childRef, this._setChildInstance);
    }
    return this._mergedRef;
  }

  getComponentViewTag() {
    return getViewTagFromInstance(this._childInstance) ?? -1;
  }

  getMaybeWrappedChildren() {
    // On web, `SkipExitingContext` reaches every child, so they need no wrappers.
    return !IS_WEB &&
      Children.count(this.props.children) > 1 &&
      this.props.skipExiting
      ? Children.map(this.props.children, (child) => (
          <LayoutAnimationConfig skipExiting>{child}</LayoutAnimationConfig>
        ))
      : this.getMaybeRefTrackedChild();
  }

  getMaybeRefTrackedChild() {
    const { children } = this.props;

    if (
      this.props.skipExiting === undefined ||
      !isValidElement<{ ref?: Ref<InstanceWithViewTag> }>(children) ||
      children.type === Fragment
    ) {
      return children;
    }

    return cloneElement(children, {
      ref: this._getMergedRef(children.props.ref),
    });
  }

  setShouldAnimateExiting() {
    if (Children.count(this.props.children) === 1) {
      const tag =
        getViewTagFromInstance(this._childInstance) ?? findNodeHandle(this);
      if (tag) {
        setShouldAnimateExitingForTag(tag, !this.props.skipExiting);
      }
    }
  }

  componentDidMount(): void {
    // StrictMode unmounts and mounts again on the first mount.
    this._isUnmountingWithSkipExiting = false;
  }

  componentWillUnmount(): void {
    if (this.props.skipExiting !== undefined) {
      this._isUnmountingWithSkipExiting = this.props.skipExiting;
      this.setShouldAnimateExiting();
    }
  }

  render(): ReactNode {
    let children = this.getMaybeWrappedChildren();

    if (IS_WEB) {
      // Rendered even without `skipExiting`, so that setting it later doesn't
      // remount the children.
      children = (
        <SkipExitingContext value={this._shouldSkipExiting}>
          {children}
        </SkipExitingContext>
      );
    }

    if (this.props.skipEntering === undefined) {
      return children;
    }

    return (
      <SkipEntering shouldSkip={this.props.skipEntering}>
        {children}
      </SkipEntering>
    );
  }
}
