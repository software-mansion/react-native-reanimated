'use strict';

import { logger } from '../../common';
import { worklet } from '../../jestUtils';
import * as PersistentUIObject from '../persistentUIObject';
import { renderUseHandler, runCommonTests } from './useHandler.shared';

jest.mock('../persistentUIObject', () => {
  const actual = jest.requireActual('../persistentUIObject');
  return {
    __esModule: true,
    ...actual,
    makePersistentUIObject: jest.fn(actual.makePersistentUIObject),
  };
});

function nonWorkletError(...names: string[]) {
  return new Error(
    `[Reanimated] Passed handlers that are not worklets. Only worklet functions are allowed. Handlers "${names.join(', ')}" are not worklets.`
  );
}

describe('useHandler (native)', () => {
  runCommonTests();

  describe('lazy context creation', () => {
    const makePersistentUIObjectMock =
      PersistentUIObject.makePersistentUIObject as jest.MockedFunction<
        typeof PersistentUIObject.makePersistentUIObject
      >;

    beforeEach(() => {
      makePersistentUIObjectMock.mockClear();
    });

    test('does not call makePersistentUIObject when context is never read', () => {
      const { rerender } = renderUseHandler({ onScroll: worklet() });

      rerender({ handlers: { onScroll: worklet() } });

      expect(makePersistentUIObjectMock).not.toHaveBeenCalled();
    });

    test('calls makePersistentUIObject at most once across reads and re-renders', () => {
      const { result, rerender } = renderUseHandler({ onScroll: worklet() });

      void result.current.context;

      rerender({ handlers: { onScroll: worklet() } });
      void result.current.context;

      expect(makePersistentUIObjectMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('non-worklet handlers', () => {
    test('throws when all handlers are non-worklets', () => {
      expect(() => {
        renderUseHandler({
          onScroll: jest.fn(),
          onPress: jest.fn(),
        });
      }).toThrow(nonWorkletError('onScroll', 'onPress'));
    });

    test('throws when a single non-worklet is mixed with worklets', () => {
      expect(() => {
        renderUseHandler({
          onScroll: worklet(),
          onPress: jest.fn(),
        });
      }).toThrow(nonWorkletError('onPress'));
    });

    test('throws on re-render when worklet is replaced with non-worklet', () => {
      const w = worklet();
      const { rerender } = renderUseHandler({ onScroll: w });

      expect(() => {
        rerender({ handlers: { onScroll: jest.fn() } });
      }).toThrow(nonWorkletError('onScroll'));
    });
  });

  describe('dependencies parameter is ignored', () => {
    beforeEach(() => {
      jest.spyOn(logger, 'warnOnce').mockImplementation();
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    test('doDependenciesDiffer is unaffected by changing deps', () => {
      const w = worklet();
      const { result, rerender } = renderUseHandler({ onScroll: w }, [1]);

      expect(result.current.doDependenciesDiffer).toBe(true);

      rerender({ handlers: { onScroll: w }, deps: [1] });
      expect(result.current.doDependenciesDiffer).toBe(false);

      // deps change but handler stays the same
      rerender({ handlers: { onScroll: w }, deps: [2] });
      expect(result.current.doDependenciesDiffer).toBe(false);

      // deps change to completely different values
      rerender({ handlers: { onScroll: w }, deps: ['a', 'b', 'c'] });
      expect(result.current.doDependenciesDiffer).toBe(false);

      expect(logger.warnOnce).toHaveBeenCalledWith(
        'Dependencies should only be used on the web and are always ignored on native. Check DevTools to see the offending code.',
        1
      );
    });

    test('doDependenciesDiffer is unaffected by undefined deps', () => {
      const w = worklet();
      const { result, rerender } = renderUseHandler({ onScroll: w }, undefined);

      expect(result.current.doDependenciesDiffer).toBe(true);

      rerender({ handlers: { onScroll: w }, deps: undefined });
      expect(result.current.doDependenciesDiffer).toBe(false);

      // handler changes - true despite deps staying undefined
      rerender({ handlers: { onScroll: worklet() }, deps: undefined });
      expect(result.current.doDependenciesDiffer).toBe(true);

      expect(logger.warnOnce).not.toHaveBeenCalled();
    });

    test('doDependenciesDiffer is unaffected by empty deps', () => {
      const w = worklet();
      const { result, rerender } = renderUseHandler({ onScroll: w }, []);

      expect(result.current.doDependenciesDiffer).toBe(true);

      rerender({ handlers: { onScroll: w }, deps: [] });
      expect(result.current.doDependenciesDiffer).toBe(false);

      // handler changes - true despite empty deps array
      rerender({ handlers: { onScroll: worklet() }, deps: [] });
      expect(result.current.doDependenciesDiffer).toBe(true);

      expect(logger.warnOnce).toHaveBeenCalledWith(
        'Dependencies should only be used on the web and are always ignored on native. Check DevTools to see the offending code.',
        1
      );
    });
  });
});
