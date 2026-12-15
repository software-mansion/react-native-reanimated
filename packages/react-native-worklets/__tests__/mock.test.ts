import { describe, expect, test } from '@jest/globals';

const mock = require('../src/mock') as typeof import('../src/index');

describe('Worklets mock', () => {
  test('runs synchronous Main Runtime calls with their arguments', () => {
    expect(mock.runOnMainSync((value: number) => value + 1, 41)).toBe(42);
    expect(mock.runOnRNSync((value: number) => value + 1, 41)).toBe(42);
  });
});
