import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';

import { makeLazyBundleRegistrar } from '../src/bundleMode/lazyBundles';

jest.mock('../src/WorkletsModule/NativeWorklets', () => ({}));
jest.mock('../src/threads', () => ({}));

const INTERNALS_PATH = 'react-native/unstable-internals-do-not-use';
const previousBundleMode = globalThis._WORKLETS_BUNDLE_MODE_ENABLED;

beforeEach(() => {
  globalThis._WORKLETS_BUNDLE_MODE_ENABLED = true;
});

afterEach(() => {
  globalThis._WORKLETS_BUNDLE_MODE_ENABLED = previousBundleMode;
  jest.resetModules();
});

test('loads the React Native HMR client only when registering a lazy bundle', () => {
  const registerBundle = jest.fn();
  const loadInternals = jest.fn(() => ({ HMRClient: { registerBundle } }));
  jest.doMock(INTERNALS_PATH, loadInternals);
  const register = makeLazyBundleRegistrar();
  const url = 'http://localhost:8081/example.bundle?platform=ios';

  expect(loadInternals).not.toHaveBeenCalled();
  register!(url);

  expect(registerBundle).toHaveBeenCalledWith(url);
});

test('skips registration when the entry point is unavailable', () => {
  jest.doMock(INTERNALS_PATH, () => {
    throw new Error('Module not found');
  });

  expect(() => makeLazyBundleRegistrar()!('example.bundle')).not.toThrow();
});

test('skips registration when the HMR client is missing', () => {
  jest.doMock(INTERNALS_PATH, () => ({}));

  expect(() => makeLazyBundleRegistrar()!('example.bundle')).not.toThrow();
});

test('skips registration when the HMR client lacks registerBundle', () => {
  jest.doMock(INTERNALS_PATH, () => ({ HMRClient: {} }));

  expect(() => makeLazyBundleRegistrar()!('example.bundle')).not.toThrow();
});

test('propagates errors when React Native initializes the HMR client', () => {
  jest.doMock(INTERNALS_PATH, () => ({
    get HMRClient() {
      throw new Error('Initialization failed');
    },
  }));

  expect(() => makeLazyBundleRegistrar()!('example.bundle')).toThrow(
    'Initialization failed'
  );
});

test('propagates errors from the HMR client', () => {
  jest.doMock(INTERNALS_PATH, () => ({
    HMRClient: {
      registerBundle() {
        throw new Error('Registration failed');
      },
    },
  }));

  expect(() => makeLazyBundleRegistrar()!('example.bundle')).toThrow(
    'Registration failed'
  );
});
