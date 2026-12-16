import { Component } from 'react';
import { findNodeHandle, Platform } from 'react-native';

import type { IAnimatedComponentInternalBase } from '../src/createAnimatedComponent/commonTypes';
import { findHostInstance } from '../src/platform-specific/findHostInstance';
import type { Fiber } from '../src/platform-specific/findHostInstanceFromFiber.native';

describe('findHostInstance', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const view = {
    __internalInstanceHandle: {},
    __nativeTag: 42,
    __viewConfig: { uiViewClassName: 'RCTView' },
  };

  test('returns a native ref without traversing the component', () => {
    expect(findHostInstance(animated(view))).toBe(view);
  });

  test('accepts a legacy host view config', () => {
    const legacy = {
      ...view,
      __viewConfig: undefined,
      _viewConfig: view.__viewConfig,
    };
    expect(findHostInstance(animated(legacy))).toBe(legacy);
  });

  test('prefers getNativeScrollRef over getScrollableNode', () => {
    const ref = {
      getNativeScrollRef: () => view,
      getScrollableNode: jest.fn(),
    };
    expect(findHostInstance(animated(ref))).toBe(view);
    expect(ref.getScrollableNode).not.toHaveBeenCalled();
  });

  test('resolves scrollable components through getScrollableNode', () => {
    const ref = { getScrollableNode: () => view };
    expect(findHostInstance(animated(ref))).toBe(view);
  });

  test('starts at the forwarded class ref even when an outer view comes first', () => {
    const inner = mounted(host(view));
    const ref = Object.assign(new Component({}), { _reactInternals: inner });
    const outer = mounted(host({ __nativeTag: 12 }));
    expect(findHostInstance(animated(ref, outer))).toBe(view);
  });

  test('traverses the class when getScrollableNode returns a view tag', () => {
    const ref = Object.assign(new Component({}), {
      getNativeScrollRef: () => null,
      getScrollableNode: () => 42,
      _reactInternals: mounted(host(view)),
    });
    expect(findHostInstance(animated(ref))).toBe(view);
  });

  test.each([null, { seek: jest.fn() }])(
    'searches the animated wrapper for a ref of %p',
    (ref) => {
      const empty = fiber(0);
      empty.sibling = fiber(0, fiber(1, host(view)));
      empty.sibling.sibling = host({ __nativeTag: 12 });
      expect(findHostInstance(animated(ref, mounted(empty)))).toBe(view);
    }
  );

  test('reads the host fields before Fabric creates its public instance', () => {
    const canonical = {
      publicInstance: null,
      nativeTag: view.__nativeTag,
      viewConfig: view.__viewConfig,
      internalInstanceHandle: view.__internalInstanceHandle,
    };
    const child = fiber(5);
    child.stateNode = { canonical };
    expect(findHostInstance(animated(null, mounted(child)))).toEqual(view);
    expect(canonical.publicInstance).toBeNull();
  });

  test('never searches siblings of a component rendering nothing', () => {
    const component = mounted(null);
    component.sibling = host(view);
    expect(findHostInstance(animated(null, component))).toBeNull();
  });

  test.each([null, undefined])(
    'stops at the first host when its state node is %s',
    (stateNode) => {
      const first = fiber(5);
      first.stateNode = stateNode;
      first.sibling = host(view);
      expect(findHostInstance(animated(null, mounted(first)))).toBeNull();
    }
  );

  test('stops at a raw text host without a public instance', () => {
    const text = fiber(6);
    text.stateNode = { node: {} };
    text.sibling = host(view);
    expect(findHostInstance(animated(null, mounted(text)))).toBeNull();
  });

  test('follows the committed root when a child is replaced', () => {
    const { previous, root } = mountedAlternates(view);
    const ref = animated(null, previous);
    expect(findHostInstance(ref)).toBe(view);
    root.current = previous.return;
    expect(findHostInstance(ref)?.__nativeTag).toBe(12);
  });

  test('matches Fabric when Suspense skips a parent with no alternate', () => {
    const { previous, current } = mountedAlternates(view);
    const oldRoot = previous.return;
    const newRoot = current.return;
    const fragment = fiber(7, current);
    const suspense = fiber(13, fragment);
    previous.return = current.return = fragment;
    fragment.return = suspense;
    suspense.return = oldRoot;
    newRoot.child = suspense;
    oldRoot.child = null;

    const wrapper = Object.assign(new Component({}), {
      _reactInternals: current,
    });
    expect(findNodeHandle(wrapper)).toBe(view.__nativeTag);
    expect(findHostInstance(animated(wrapper))).toBe(view);
  });

  test('finds the current alternate in a shared child list after a bailout', () => {
    const { previous, current, root } = mountedAlternates(view);
    const first = fiber(0);
    first.sibling = current;
    previous.return.child = current.return.child = first;
    root.current = previous.return;

    expect(findHostInstance(animated(null, previous))).toBe(view);
  });

  test('checks child lists when both alternates point to the same parent', () => {
    const { previous, current } = mountedAlternates(view);
    previous.return = current.return;

    expect(findHostInstance(animated(null, previous))).toBe(view);
  });

  test.each([2, 4096])('ignores a pending mount with flags %i', (flags) => {
    const component = mounted(host(view));
    component.flags = flags;
    expect(findHostInstance(animated(null, component))).toBeNull();
  });

  test.each([
    [87, 2, null],
    [87, 4096, null],
    [88, 2, view],
    [88, 4096, view],
  ] as const)(
    'checks a parent with an alternate on RN 0.%i with flag %i',
    (minor, flags, expected) => {
      jest.replaceProperty(Platform.constants, 'reactNativeVersion', {
        ...Platform.constants.reactNativeVersion,
        major: 0,
        minor,
      });
      const { current: parent } = mountedAlternates(view);
      const child = fiber(1, host(view));
      child.return = parent;
      parent.child = child;
      parent.flags = flags;
      expect(findHostInstance(animated(null, child))).toBe(expected);
    }
  );

  test('rejects a detached component', () => {
    expect(() =>
      findHostInstance(animated(null, fiber(1, host(view))))
    ).toThrow('unmounted component');
  });
});

function animated(componentRef: unknown, internals?: Fiber) {
  return {
    _componentRef: componentRef,
    _reactInternals: internals,
  } as unknown as IAnimatedComponentInternalBase;
}

function mountedAlternates(view: object) {
  const previous = mounted(host({ __nativeTag: 12 }));
  const current = mounted(host(view));
  linkAlternates(previous, current);
  linkAlternates(previous.return, current.return);
  const root = { current: current.return };
  previous.return.stateNode = current.return.stateNode = root;
  return { previous, current, root };
}

function mounted(child: Fiber | null) {
  const component = fiber(1, child);
  const root = fiber(3, component);
  return Object.assign(component, { return: root });
}

function host(publicInstance: object) {
  const instance = fiber(5);
  instance.stateNode = { canonical: { publicInstance } };
  return instance;
}

function fiber(tag: number, child: Fiber | null = null): Fiber {
  return {
    tag,
    flags: 0,
    return: null,
    child,
    sibling: null,
    alternate: null,
    stateNode: null,
  };
}

function linkAlternates(a: Fiber, b: Fiber) {
  a.alternate = b;
  b.alternate = a;
}
