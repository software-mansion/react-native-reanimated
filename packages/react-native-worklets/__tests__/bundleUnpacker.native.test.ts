import { describe, expect, jest, test } from '@jest/globals';

import type { bundleValueUnpacker } from '../src/memory/bundleUnpacker';

describe('bundleValueUnpacker', () => {
  test('requires a module ID and defers module loading errors until invocation', () => {
    const worklet = () => 1;
    const globals = globalThis as unknown as {
      __r?: (id: number | string) => unknown;
    };
    const previousRequire = globals.__r;
    const nonErrorValues = new Map<number | string, unknown>([
      [3, null],
      [4, Object.create(null)],
    ]);
    globals.__r = (id: number | string) => {
      if (id === 1 || id === 0 || id === 'name') {
        return { default: worklet };
      }
      if (nonErrorValues.has(id)) {
        throw nonErrorValues.get(id);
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
        expect(() => unpack({ __workletHash: 1 } as never)).toThrow(
          'Missing Metro module ID'
        );
        expect(unpack({ __moduleId: 0, __workletHash: 2 } as never)).toBe(
          worklet
        );
        expect(unpack({ __moduleId: 'name', __workletHash: 2 } as never)).toBe(
          worklet
        );
        const unresolved = unpack({ __moduleId: 2 } as never) as () => void;
        expect(unresolved).toThrow('Unable to resolve worklet from module 2');
        const thrownNull = unpack({ __moduleId: 3 } as never) as () => void;
        expect(thrownNull).toThrow('Original error: null');
        const thrownBareObject = unpack({
          __moduleId: 4,
        } as never) as () => void;
        expect(thrownBareObject).toThrow(
          'Original error: a value that cannot be converted to a string'
        );
        const thrownBrokenError = unpack({
          __moduleId: 5,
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
