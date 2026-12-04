import HMRClient from 'metro-runtime/src/modules/HMRClient';

describe('HMRClient of the vendored metro-runtime', () => {
  test('registers and removes a module update listener', () => {
    const subscription = HMRClient.addModuleUpdateListener(() => {});
    expect(typeof subscription.remove).toBe('function');
    subscription.remove();
  });
});
