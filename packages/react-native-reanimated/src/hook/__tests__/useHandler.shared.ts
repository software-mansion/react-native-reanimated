'use strict';

import { Platform } from 'react-native';
import type { WorkletFunction } from 'react-native-worklets';

import { cloneWorklet, worklet } from '../../jestUtils';
import type { DependencyList } from '../commonTypes';
import { useHandler } from '../useHandler';

type Handlers = Parameters<typeof useHandler>[0];

type ClosureProperty = Pick<WorkletFunction, '__closure'>;

interface RenderProps {
  handlers: Handlers;
  deps?: DependencyList;
}

const { renderHook } =
  Platform.OS === 'web'
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@testing-library/react')
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@testing-library/react-native');

export function renderUseHandler(handlers: Handlers, deps?: DependencyList) {
  return renderHook(
    ({ handlers: h, deps: d }: RenderProps) => useHandler(h, d),
    { initialProps: { handlers, deps } as RenderProps }
  );
}

export function runCommonTests() {
  describe('context', () => {
    test('preserves the same mutable context object across re-renders', () => {
      const { result, rerender } = renderUseHandler({
        onScroll: worklet(),
        onPress: worklet(),
      });

      const { context } = result.current;
      context.value = 42;

      rerender({ handlers: { onScroll: worklet() } });

      expect(result.current.context).toBe(context);
      expect(result.current.context.value).toBe(42);
    });
  });

  describe('doDependenciesDiffer (worklet handlers)', () => {
    test('is true on initial render', () => {
      const { result } = renderUseHandler({ onScroll: worklet() });

      expect(result.current.doDependenciesDiffer).toBe(true);
    });

    describe('is true', () => {
      test('when a new handler is added', () => {
        const w = worklet();
        const { result, rerender } = renderUseHandler({ onScroll: w });

        rerender({ handlers: { onScroll: w, onPress: worklet() } });

        expect(result.current.doDependenciesDiffer).toBe(true);
      });

      test('when a handler is removed', () => {
        const w1 = worklet();
        const w2 = worklet();
        const { result, rerender } = renderUseHandler({
          onScroll: w1,
          onPress: w2,
        });

        rerender({ handlers: { onScroll: w1 } });

        expect(result.current.doDependenciesDiffer).toBe(true);
      });

      test('when a handler key is replaced', () => {
        const w = worklet();
        const { result, rerender } = renderUseHandler({ onScroll: w });

        rerender({ handlers: { onDrag: w } });

        expect(result.current.doDependenciesDiffer).toBe(true);
      });

      test('when worklet hash changes', () => {
        const w = worklet();
        w.__closure = [1];
        const { result, rerender } = renderUseHandler({ onScroll: w });

        const w2 = worklet();
        w2.__closure = [1];
        rerender({ handlers: { onScroll: w2 } });

        expect(result.current.doDependenciesDiffer).toBe(true);
      });

      test.each<{
        name: string;
        before: ClosureProperty;
        after: ClosureProperty;
      }>([
        {
          name: 'closure order changes',
          before: { __closure: [1, 2] },
          after: { __closure: [2, 1] },
        },
        {
          name: 'closure has additional values',
          before: { __closure: [1] },
          after: { __closure: [1, 2] },
        },
        {
          name: 'closure values change (same length)',
          before: { __closure: [1] },
          after: { __closure: [2] },
        },
        {
          name: 'closure value references differ (same shape, different object)',
          before: { __closure: [{ nested: true }] },
          after: { __closure: [{ nested: true }] },
        },
        {
          name: 'worklet gains a closure',
          before: {},
          after: { __closure: [1] },
        },
        {
          name: 'worklet loses its closure',
          before: { __closure: [1] },
          after: {},
        },
      ])('when $name for same hash', ({ before, after }) => {
        const w = Object.assign(worklet(), before);
        const { result, rerender } = renderUseHandler({ onScroll: w });

        const w2 = Object.assign(worklet(), after, {
          __workletHash: w.__workletHash,
        });
        rerender({ handlers: { onScroll: w2 } });

        expect(result.current.doDependenciesDiffer).toBe(true);
      });
    });

    describe('is false', () => {
      test.each<{ name: string; closure: ClosureProperty }>([
        { name: 'no captured values', closure: {} },
        {
          name: 'equal captured values',
          closure: { __closure: [1, NaN, 'hello'] },
        },
      ])(
        'when distinct worklets have the same hash and $name',
        ({ closure }) => {
          const w = Object.assign(worklet(), closure);
          const { result, rerender } = renderUseHandler({ onScroll: w });
          const cloned = cloneWorklet(w);

          expect(cloned).not.toBe(w);
          if (w.__closure !== undefined) {
            expect(cloned.__closure).not.toBe(w.__closure);
          }

          rerender({ handlers: { onScroll: cloned } });

          expect(result.current.doDependenciesDiffer).toBe(false);
        }
      );

      test('when re-rendering with unmodified handlers object', () => {
        const handlers = { onScroll: worklet() };
        const { result, rerender } = renderUseHandler(handlers);

        expect(result.current.doDependenciesDiffer).toBe(true);

        rerender({ handlers });

        expect(result.current.doDependenciesDiffer).toBe(false);
      });

      test('when handler object reference changes but worklets have same hash and closure', () => {
        const w1 = worklet();
        w1.__closure = [1];
        const w2 = worklet();
        w2.__closure = ['hello'];

        const { result, rerender } = renderUseHandler({
          onScroll: w1,
          onPress: w2,
        });

        expect(result.current.doDependenciesDiffer).toBe(true);

        rerender({
          handlers: {
            onScroll: cloneWorklet(w1),
            onPress: cloneWorklet(w2),
          },
        });

        expect(result.current.doDependenciesDiffer).toBe(false);
      });

      test.each([
        { name: 'stays undefined', after: { onPress: undefined } },
        { name: 'is left out', after: {} },
      ])('when an undefined handler $name', ({ after }) => {
        const w = worklet();
        const { result, rerender } = renderUseHandler({
          onScroll: w,
          onPress: undefined,
        });

        rerender({ handlers: { onScroll: w, ...after } });

        expect(result.current.doDependenciesDiffer).toBe(false);
      });

      test('when every handler stays undefined', () => {
        const { result, rerender } = renderUseHandler({ onScroll: undefined });

        rerender({ handlers: { onScroll: undefined } });

        expect(result.current.doDependenciesDiffer).toBe(false);
      });
    });

    test('is true when a worklet handler becomes undefined', () => {
      const w = worklet();
      const { result, rerender } = renderUseHandler({ onScroll: w });

      rerender({ handlers: { onScroll: undefined } });

      expect(result.current.doDependenciesDiffer).toBe(true);
    });

    test('is true when an undefined handler becomes a worklet', () => {
      const w = worklet();
      const { result, rerender } = renderUseHandler({
        onScroll: w,
        onPress: undefined,
      });

      rerender({ handlers: { onScroll: w, onPress: worklet() } });

      expect(result.current.doDependenciesDiffer).toBe(true);
    });
  });

  describe('doDependenciesDiffer outside development', () => {
    const globalWithDev = globalThis as unknown as { __DEV__: boolean };
    let originalDev: boolean;

    beforeEach(() => {
      originalDev = globalWithDev.__DEV__;
      globalWithDev.__DEV__ = false;
    });

    afterEach(() => {
      globalWithDev.__DEV__ = originalDev;
    });

    test('is true when a handler that is not a worklet changes', () => {
      const w = worklet();
      const { result, rerender } = renderUseHandler({
        onScroll: w,
        onPress: jest.fn(),
      });

      rerender({ handlers: { onScroll: w, onPress: jest.fn() } });

      expect(result.current.doDependenciesDiffer).toBe(true);
    });

    test('is false when a handler that is not a worklet stays the same', () => {
      const w = worklet();
      const handler = jest.fn();
      const { result, rerender } = renderUseHandler({
        onScroll: w,
        onPress: handler,
      });

      rerender({ handlers: { onScroll: w, onPress: handler } });

      expect(result.current.doDependenciesDiffer).toBe(false);
    });
  });

  describe('edge cases', () => {
    test('handles empty handlers object', () => {
      const { result } = renderUseHandler({});

      expect(result.current.doDependenciesDiffer).toBe(true);
      expect(result.current.context).toBeDefined();
    });

    test('empty handlers object does not differ on re-render', () => {
      const { result, rerender } = renderUseHandler({});

      expect(result.current.doDependenciesDiffer).toBe(true);

      rerender({ handlers: {} });

      expect(result.current.doDependenciesDiffer).toBe(false);
    });
  });

  describe('return value', () => {
    test('should not return useWeb', () => {
      const { result } = renderUseHandler({ onScroll: worklet() });

      expect(result.current).not.toHaveProperty('useWeb');
    });

    test('should return context and doDependenciesDiffer', () => {
      const { result } = renderUseHandler({ onScroll: worklet() });

      expect(result.current).toHaveProperty('context');
      expect(result.current).toHaveProperty('doDependenciesDiffer');
    });
  });
}
