import { describe, expect, jest, test } from '@jest/globals';

import type { bundleValueUnpacker } from '../src/memory/bundleUnpacker';

describe('bundleValueUnpacker', () => {
  test('uses the hash as the module ID and defers loading errors until invocation', () => {
    const worklet = () => 1;
    const globals = globalThis as unknown as { __r?: (id: number) => unknown };
    const previousRequire = globals.__r;
    const nonErrorValues = new Map<number, unknown>([
      [3, null],
      [4, Object.create(null)],
    ]);
    globals.__r = (id: number) => {
      if (id === 1) {
        return { default: worklet };
      }
      if (nonErrorValues.has(id)) {
        throw nonErrorValues.get(id);
      }
      if (id === 6) {
        return {
          default:
            ([value]: number[]) =>
            () =>
              value,
        };
      }
      if (id === 5) {
        const error = new Error();
        Object.defineProperty(error, 'message', {
          get() {
            throw new Error('message getter');
          },
        });
        throw error;
      }
      throw new Error(`Requiring unknown module "${id}".`);
    };
    try {
      jest.isolateModules(() => {
        const { bundleValueUnpacker: unpack } =
          require('../src/memory/bundleUnpacker') as {
            bundleValueUnpacker: typeof bundleValueUnpacker;
          };
        expect(unpack({ __workletHash: 1 } as never)).toBe(worklet);
        const captured = unpack({
          __workletHash: 6,
          __closure: [42],
        } as never) as () => number;
        expect(captured()).toBe(42);
        const unresolved = unpack({ __workletHash: 2 } as never) as () => void;
        expect(unresolved).toThrow('Unable to resolve worklet with hash 2');
        const thrownNull = unpack({ __workletHash: 3 } as never) as () => void;
        expect(thrownNull).toThrow('Original error: null');
        const thrownBareObject = unpack({
          __workletHash: 4,
        } as never) as () => void;
        expect(thrownBareObject).toThrow(
          'Original error: a value that cannot be converted to a string'
        );
        const thrownBrokenError = unpack({
          __workletHash: 5,
        } as never) as () => void;
        expect(thrownBrokenError).toThrow(
          'Original error: a value that cannot be converted to a string'
        );
      });
    } finally {
      globals.__r = previousRequire;
    }
  });
});
