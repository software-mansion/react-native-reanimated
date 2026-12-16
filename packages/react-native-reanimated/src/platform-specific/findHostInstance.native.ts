'use strict';

import { Component } from 'react';

import type { InternalHostInstance } from '../commonTypes';
import type { IAnimatedComponentInternalBase } from '../createAnimatedComponent/commonTypes';
import { findHostInstanceFromFiber } from './findHostInstanceFromFiber';
import type { HostInstance } from './types';

export function findHostInstance(
  ref: IAnimatedComponentInternalBase | InternalHostInstance
): HostInstance | null {
  const componentRef = (ref as IAnimatedComponentInternalBase)._componentRef as
    | (HostInstance & ScrollableRef)
    | null
    | undefined;

  return (
    findHostInstanceFastPath(componentRef) ??
    findHostInstanceFromScrollableRef(componentRef) ??
    findHostInstanceFromFiber(
      componentRef instanceof Component ? componentRef : ref
    )
  );
}

function findHostInstanceFastPath(
  maybeNativeRef: HostInstance | null | undefined
) {
  if (
    maybeNativeRef?.__internalInstanceHandle &&
    maybeNativeRef.__nativeTag &&
    // ReactFabricHostComponent (e.g. react-native-macos) exposes `_viewConfig`;
    // ReactNativeElement uses `__viewConfig`.
    (maybeNativeRef.__viewConfig || maybeNativeRef._viewConfig)
  ) {
    return maybeNativeRef;
  }
  return undefined;
}

type ScrollableRef = {
  getNativeScrollRef?: () => HostInstance | null;
  getScrollableNode?: () => HostInstance | number | null;
};

function findHostInstanceFromScrollableRef(
  maybeScrollableRef: ScrollableRef | null | undefined
) {
  if (!maybeScrollableRef) {
    return undefined;
  }

  const hostInstance = findHostInstanceFastPath(
    maybeScrollableRef.getNativeScrollRef?.()
  );
  if (hostInstance) {
    return hostInstance;
  }

  const scrollableNode = maybeScrollableRef.getScrollableNode?.();
  if (!scrollableNode || typeof scrollableNode === 'number') {
    return undefined;
  }
  return findHostInstanceFastPath(scrollableNode);
}
