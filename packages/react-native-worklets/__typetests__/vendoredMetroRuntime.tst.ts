import HMRClient from 'metro-runtime/src/modules/HMRClient';
import { describe, expect, test } from 'tstyche';

describe('HMRClient of the vendored metro-runtime', () => {
  test('declares addModuleUpdateListener', () => {
    expect(HMRClient.addModuleUpdateListener).type.toBeCallableWith(
      (code: string, sourceURL: string) => {
        console.log(code, sourceURL);
      }
    );
  });

  test('returns a subscription that can be removed', () => {
    expect(
      HMRClient.addModuleUpdateListener(() => {}).remove
    ).type.toBe<() => void>();
  });
});
