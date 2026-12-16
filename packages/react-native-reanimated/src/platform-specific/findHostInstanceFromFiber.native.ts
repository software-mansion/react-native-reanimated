/*
 * @license
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * Adapted from React Native 0.89's Fabric renderer under the MIT license.
 * https://github.com/react/react-native/blob/v0.89.0/LICENSE
 * https://github.com/react/react-native/blob/v0.89.0/packages/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js#L1710-L1806
 *
 * WARNING — This traversal relies on private React and Fabric internals.
 * When upgrading React Native, check the Fiber tags, mount flags, current
 * branch selection and canonical host fields against the bundled renderer.
 */
'use strict';

import { Platform } from 'react-native';

import type { HostInstance } from './types';

const HostRoot = 3;
const HostComponent = 5;
const HostText = 6;
const HostHoistable = 26;
const HostSingleton = 27;

const Placement = 2;
const Hydrating = 4096;

export type Fiber = {
  tag: number;
  flags: number;
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  alternate: Fiber | null;
  stateNode: unknown;
};

type FabricInstance = {
  canonical?: {
    publicInstance: HostInstance | null;
    nativeTag: number;
    viewConfig: Record<string, unknown>;
    internalInstanceHandle: Record<string, unknown>;
  };
};

export function findHostInstanceFromFiber(
  component: object
): HostInstance | null {
  const { _reactInternals: fiber } = component as { _reactInternals?: Fiber };
  if (!fiber) {
    throwUnmountedError();
  }

  const current = findCurrentFiberUsingSlowPath(fiber);
  const host = current && findCurrentHostFiberImpl(current);
  if (!host?.stateNode) {
    return null;
  }

  const { canonical } = host.stateNode as FabricInstance;
  if (!canonical) {
    return null;
  }
  return (
    canonical.publicInstance ?? {
      __nativeTag: canonical.nativeTag,
      __viewConfig: canonical.viewConfig,
      __internalInstanceHandle: canonical.internalInstanceHandle,
    }
  );
}

function findCurrentFiberUsingSlowPath(fiber: Fiber): Fiber | null {
  const alternate = fiber.alternate;
  if (!alternate) {
    const nearestMounted = getNearestMountedFiber(fiber);
    if (!nearestMounted) {
      throwUnmountedError();
    }
    return nearestMounted === fiber ? fiber : null;
  }

  let a = fiber;
  let b = alternate;
  while (a.return) {
    const parentA = a.return;
    const parentB = parentA.alternate;
    if (!parentB) {
      if (!parentA.return) {
        break;
      }
      a = parentA.return;
      b = a;
      continue;
    }

    if (parentA.child === parentB.child) {
      const child = findChild(parentA, a, b);
      if (!child || getNearestMountedFiber(parentA) !== parentA) {
        throwUnmountedError();
      }
      return child === a ? fiber : alternate;
    }

    if (a.return !== b.return) {
      a = parentA;
      b = parentB;
    } else {
      const childA = findChild(parentA, a, b);
      const childB = childA ? null : findChild(parentB, a, b);
      if (!childA && !childB) {
        throw new Error(
          '[Reanimated] Child was not found in either parent tree.'
        );
      }
      const keepOrder = childA ? childA === a : childB !== a;
      a = keepOrder ? parentA : parentB;
      b = keepOrder ? parentB : parentA;
    }

    if (a.alternate !== b) {
      throw new Error('[Reanimated] Parent fibers must be alternates.');
    }
  }

  if (a.tag !== HostRoot) {
    throwUnmountedError();
  }
  return (a.stateNode as { current: Fiber }).current === a ? fiber : alternate;
}

function getNearestMountedFiber(fiber: Fiber): Fiber | null {
  let nearestMounted: Fiber | null = fiber;
  let node = fiber;
  const { major, minor } = Platform.constants.reactNativeVersion;
  const scanToRoot = !fiber.alternate && major === 0 && minor < 88;
  while (scanToRoot || !node.alternate) {
    if (node.flags & (Placement | Hydrating)) {
      nearestMounted = node.return;
    }
    if (!node.return) {
      break;
    }
    node = node.return;
  }
  while (node.return) {
    node = node.return;
  }
  return node.tag === HostRoot ? nearestMounted : null;
}

function findChild(parent: Fiber, a: Fiber, b: Fiber): Fiber | null {
  let child = parent.child;
  while (child) {
    if (child === a || child === b) {
      return child;
    }
    child = child.sibling;
  }
  return null;
}

function findCurrentHostFiberImpl(node: Fiber): Fiber | null {
  const { tag } = node;
  if (
    tag === HostComponent ||
    tag === HostHoistable ||
    tag === HostSingleton ||
    tag === HostText
  ) {
    return node;
  }
  let child = node.child;
  while (child) {
    const host = findCurrentHostFiberImpl(child);
    if (host) {
      return host;
    }
    child = child.sibling;
  }
  return null;
}

function throwUnmountedError(): never {
  throw new Error(
    '[Reanimated] Unable to find node on an unmounted component.'
  );
}
