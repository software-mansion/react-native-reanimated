import type { InternalHostInstance } from '../src/commonTypes';
import type * as FabricUtils from '../src/fabricUtils.native';

const INTERNALS_PATH = 'react-native/unstable-internals-do-not-use';
const REACT_FABRIC_PUBLIC_INSTANCE_PATH =
  'react-native/Libraries/ReactNative/ReactFabricPublicInstance/ReactFabricPublicInstance';

const FABRIC_UTILS_PATH = '../src/fabricUtils.native';

function makeHostInstance(node: unknown) {
  return { __internalInstanceHandle: { stateNode: { node } } };
}

function requireFabricUtils(): typeof FabricUtils {
  return jest.requireActual(FABRIC_UTILS_PATH);
}

describe('getShadowNodeWrapperFromRef', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  describe('when React Native exposes getShadowNodeFromDOMNode', () => {
    const loadLegacy = jest.fn(() => ({}));
    let getShadowNodeFromDOMNode: jest.Mock;
    let getShadowNodeWrapperFromRef: typeof FabricUtils.getShadowNodeWrapperFromRef;

    beforeEach(() => {
      getShadowNodeFromDOMNode = jest.fn();
      jest.doMock(INTERNALS_PATH, () => ({
        getShadowNodeFromDOMNode,
      }));
      jest.doMock(REACT_FABRIC_PUBLIC_INSTANCE_PATH, loadLegacy);
      getShadowNodeWrapperFromRef =
        requireFabricUtils().getShadowNodeWrapperFromRef;
    });

    test('does not load the legacy helper', () => {
      expect(loadLegacy).not.toHaveBeenCalled();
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

      const ref = {
        getNativeScrollRef: () => null,
        _reactInternals: {
          tag: 1,
          return: { tag: 3 },
          child: {
            tag: 5,
            stateNode: { canonical: { publicInstance: hostInstance } },
          },
        },
      } as unknown as InternalHostInstance;

      expect(getShadowNodeWrapperFromRef(ref)).toBe(node);
      expect(getShadowNodeFromDOMNode).toHaveBeenCalledWith(hostInstance);
    });

    test('throws when the component renders nothing', () => {
      const ref = {
        _reactInternals: { tag: 1, return: { tag: 3 }, child: null },
      } as unknown as InternalHostInstance;

      expect(() => getShadowNodeWrapperFromRef(ref)).toThrow(
        '[Reanimated] Failed to find host instance for a ref.'
      );
      expect(getShadowNodeFromDOMNode).not.toHaveBeenCalled();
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

  test('uses the shadow node helper from the installed React Native', () => {
    jest.dontMock(INTERNALS_PATH);
    jest.dontMock(REACT_FABRIC_PUBLIC_INSTANCE_PATH);

    type GetNode = (ref: InternalHostInstance) => unknown;
    const internals = jest.requireActual<{
      getShadowNodeFromDOMNode?: GetNode;
    }>(INTERNALS_PATH);
    const getNode = internals.getShadowNodeFromDOMNode
      ? jest.spyOn(internals, 'getShadowNodeFromDOMNode')
      : jest.spyOn(
          jest.requireActual<{ getNodeFromPublicInstance: GetNode }>(
            REACT_FABRIC_PUBLIC_INSTANCE_PATH
          ),
          'getNodeFromPublicInstance'
        );
    try {
      const node = { shadowNode: true };
      const ref = makeHostInstance(node) as unknown as InternalHostInstance;

      expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
      expect(getNode).toHaveBeenCalledWith(ref);
    } finally {
      getNode.mockRestore();
    }
  });

  test('uses the previous React Native helper when the new export is missing', () => {
    jest.doMock(INTERNALS_PATH, () => ({}));

    const node = { shadowNode: true };
    const getNodeFromPublicInstance = jest.fn(() => node);
    jest.doMock(REACT_FABRIC_PUBLIC_INSTANCE_PATH, () => ({
      getNodeFromPublicInstance,
    }));
    const ref = makeHostInstance({
      stale: true,
    }) as unknown as InternalHostInstance;

    expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
    expect(getNodeFromPublicInstance).toHaveBeenCalledWith(ref);
  });

  test('uses the previous default export when the entry point is missing', () => {
    jest.doMock(INTERNALS_PATH, () => {
      throw new Error('[Reanimated] Module not found');
    });

    const node = { shadowNode: true };
    const getNodeFromPublicInstance = jest.fn(() => node);
    jest.doMock(REACT_FABRIC_PUBLIC_INSTANCE_PATH, () => ({
      default: { getNodeFromPublicInstance },
    }));
    const ref = makeHostInstance({
      stale: true,
    }) as unknown as InternalHostInstance;

    expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
    expect(getNodeFromPublicInstance).toHaveBeenCalledWith(ref);
  });

  test('reads the internal handle when neither React Native helper is available', () => {
    jest.doMock(INTERNALS_PATH, () => ({}));
    jest.doMock(REACT_FABRIC_PUBLIC_INSTANCE_PATH, () => {
      throw new Error('[Reanimated] Module not found');
    });

    const node = { shadowNode: true };
    const ref = makeHostInstance(node) as unknown as InternalHostInstance;

    expect(requireFabricUtils().getShadowNodeWrapperFromRef(ref)).toBe(node);
  });
});
