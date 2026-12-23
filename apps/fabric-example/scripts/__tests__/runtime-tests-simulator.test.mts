import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  availableSimulators,
  pickSimulator,
} from '../runtime-tests-simulator.mts';

const RUNTIME = 'com.apple.CoreSimulator.SimRuntime';

function device(name: string, udid: string, isAvailable = true) {
  return { name, udid, isAvailable };
}

describe('pickSimulator', () => {
  it('takes the iPhone 17 Pro with the newest iOS', () => {
    const picked = pickSimulator({
      devices: {
        [`${RUNTIME}.iOS-27-2`]: [
          device('iPhone Duo', 'duo'),
          device('iPhone 17 Pro', '27.2'),
        ],
        [`${RUNTIME}.iOS-27-10`]: [device('iPhone 17 Pro', '27.10')],
        [`${RUNTIME}.iOS-18-6`]: [device('iPhone 17 Pro', '18.6')],
      },
    });
    assert.deepEqual(picked, {
      name: 'iPhone 17 Pro',
      udid: '27.10',
      os: 'iOS 27.10',
    });
  });

  it('does not fall back to another model or an unavailable device', () => {
    const list = {
      devices: {
        [`${RUNTIME}.iOS-27-2`]: [
          device('iPhone 17 Pro', 'unavailable', false),
          device('iPhone 17 Pro Max', 'max'),
        ],
      },
    };
    assert.equal(pickSimulator(list), undefined);
    assert.deepEqual(availableSimulators(list), [
      { name: 'iPhone 17 Pro Max', udid: 'max', os: 'iOS 27.2' },
    ]);
  });
});
