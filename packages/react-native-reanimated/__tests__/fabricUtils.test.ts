/* eslint-disable eslint-core/camelcase */
import type { InternalHostInstance } from '../src/commonTypes';
import type * as FabricUtils from '../src/fabricUtils.native';

const INTERNALS_PATH = 'react-native/unstable-internals-do-not-use';

const FABRIC_UTILS_PATH = '../src/fabricUtils.native';

jest.mock('react-native/Libraries/Renderer/shims/ReactFabric', () => ({
  findHostInstance_DEPRECATED: jest.fn(),
}));

function requireReactFabric(): { findHostInstance_DEPRECATED: jest.Mock } {
  return jest.requireMock('react-native/Libraries/Renderer/shims/ReactFabric');
}

function makeHostInstance(node: unknown) {
  return { __internalInstanceHandle: { stateNode: { node } } };
}

function requireFabricUtils(): typeof FabricUtils {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require(FABRIC_UTILS_PATH);
}

describe('getShadowNodeWrapperFromRef', () => {
  describe('when React Native exposes getShadowNodeFromDOMNode', () => {
    let getShadowNodeFromDOMNode: jest.Mock;
    let getShadowNodeWrapperFromRef: typeof FabricUtils.getShadowNodeWrapperFromRef;

    beforeEach(() => {
      jest.resetModules();
      getShadowNodeFromDOMNode = jest.fn();
      jest.doMock(INTERNALS_PATH, () => ({
        getShadowNodeFromDOMNode,
      }));
      getShadowNodeWrapperFromRef =
        requireFabricUtils().getShadowNodeWrapperFromRef;
    });

    test('prefers the explicitly passed host instance', () => {
      const node = { shadowNode: true };
      const hostInstance = makeHostInstance(node);
      getShadowNodeFromDOMNode.mockReturnValue(node);

      expect(
        getShadowNodeWrapperFromRef({} as InternalHostInstance, hostInstance)
      ).toBe(node);
      expect(getShadowNodeFromDOMNode).toHaveBeenCalledWith(hostInstance);
    });

    test('resolves scrollable refs through getNativeScrollRef', () => {
      const node = { shadowNode: true };
      const hostInstance = makeHostInstance(node);
      getShadowNodeFromDOMNode.mockReturnValue(node);

      const ref = {
        getNativeScrollRef: () => hostInstance,
      } as unknown as InternalHostInstance;

      expect(getShadowNodeWrapperFromRef(ref)).toBe(node);
      expect(getShadowNodeFromDOMNode).toHaveBeenCalledWith(hostInstance);
    });

    test('falls back to _reactInternals when getNativeScrollRef returns null', () => {
      const node = { shadowNode: true };
      const hostInstance = makeHostInstance(node);
      getShadowNodeFromDOMNode.mockReturnValue(node);
      requireReactFabric().findHostInstance_DEPRECATED.mockReturnValue(
        hostInstance
      );

      const ref = {
        getNativeScrollRef: () => null,
        _reactInternals: {},
      } as unknown as InternalHostInstance;

      expect(getShadowNodeWrapperFromRef(ref)).toBe(node);
      expect(getShadowNodeFromDOMNode).toHaveBeenCalledWith(hostInstance);
    });

    test('throws when no shadow node can be resolved', () => {
      getShadowNodeFromDOMNode.mockReturnValue(null);

      expect(() =>
        getShadowNodeWrapperFromRef(
          {} as InternalHostInstance,
          makeHostInstance({ stale: true })
        )
      ).toThrow('[Reanimated] Failed to find shadow node for a ref.');
    });

    test('throws when the ref is neither a host instance nor a React component', () => {
      expect(() =>
        getShadowNodeWrapperFromRef({} as InternalHostInstance)
      ).toThrow('[Reanimated] Failed to find host instance for a ref.');
    });
  });

  test('resolves a shadow node with the installed React Native', () => {
    jest.resetModules();
    jest.dontMock(INTERNALS_PATH);
    jest.dontMock('react-native/Libraries/Renderer/shims/ReactFabric');

    const node = { shadowNode: true };
    const ref = makeHostInstance(node) as unknown as InternalHostInstance;

    expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
  });

  test('reads the internal handle when the helper is missing', () => {
    jest.resetModules();
    jest.doMock(INTERNALS_PATH, () => ({}));

    const node = { shadowNode: true };
    const ref = makeHostInstance(node) as unknown as InternalHostInstance;

    expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
  });

  test('reads the internal handle when the entry point is missing', () => {
    jest.resetModules();
    jest.doMock(INTERNALS_PATH, () => {
      throw new Error('[Reanimated] Module not found');
    });

    const node = { shadowNode: true };
    const ref = makeHostInstance(node) as unknown as InternalHostInstance;

    expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
  });
});
