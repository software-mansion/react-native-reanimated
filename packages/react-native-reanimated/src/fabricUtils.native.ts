'use strict';

import type { InternalHostInstance, ShadowNodeWrapper } from './commonTypes';
import { findHostInstance } from './platform-specific/findHostInstance';
import type { HostInstance } from './platform-specific/types';

type GetShadowNode = (
  publicInstance: HostInstance
) => ShadowNodeWrapper | null | undefined;

const getShadowNode =
  resolveGetShadowNodeFromDOMNode() ??
  resolveGetNodeFromPublicInstance() ??
  getShadowNodeFromHandle;

function resolveGetShadowNodeFromDOMNode(): GetShadowNode | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native/unstable-internals-do-not-use')
      .getShadowNodeFromDOMNode;
  } catch {
    return undefined;
  }
}

function resolveGetNodeFromPublicInstance(): GetShadowNode | undefined {
  try {
    const ReactFabricPublicInstance =
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
      require('react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactFabricPublicInstance');
    return (
      ReactFabricPublicInstance?.getNodeFromPublicInstance ??
      ReactFabricPublicInstance?.default?.getNodeFromPublicInstance
    );
  } catch {
    return undefined;
  }
}

function getShadowNodeFromHandle(publicInstance: HostInstance) {
  return (
    publicInstance?.__internalInstanceHandle?.stateNode as
      | { node?: ShadowNodeWrapper }
      | undefined
  )?.node;
}

function resolvePublicInstance(
  ref: InternalHostInstance,
  hostInstance?: HostInstance
): HostInstance {
  if (hostInstance?.__internalInstanceHandle) {
    return hostInstance;
  }
  if (ref?.__internalInstanceHandle) {
    return ref as HostInstance;
  }
  const nativeScrollRef = ref.getNativeScrollRef?.();
  if (nativeScrollRef) {
    return nativeScrollRef as HostInstance;
  }
  if ((ref as { _reactInternals?: unknown })._reactInternals) {
    const host = findHostInstance(ref);
    if (host) {
      return host;
    }
  }
  throw new Error(`[Reanimated] Failed to find host instance for a ref.`);
}

export function getShadowNodeWrapperFromRef(
  ref: InternalHostInstance,
  hostInstance?: HostInstance
): ShadowNodeWrapper {
  const publicInstance = resolvePublicInstance(ref, hostInstance);
  const shadowNodeWrapper = getShadowNode(publicInstance);

  if (!shadowNodeWrapper) {
    throw new Error(`[Reanimated] Failed to find shadow node for a ref.`);
  }

  return shadowNodeWrapper;
}
