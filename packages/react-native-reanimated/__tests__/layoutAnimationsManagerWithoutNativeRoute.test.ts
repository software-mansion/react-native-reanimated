import { initializeLayoutAnimationsManager } from '../src/layoutReanimation/animationsManager.native';

jest.mock('../src/featureFlags', () => ({
  ...jest.requireActual('../src/featureFlags'),
  getStaticFeatureFlag: () => false,
}));

jest.mock('react-native-worklets', () =>
  jest.requireActual('../../react-native-worklets/src/mock')
);

test('the manager has no native builds when the native layout flags are off', () => {
  initializeLayoutAnimationsManager();

  expect(Object.keys(globalThis.LayoutAnimationsManager).sort()).toEqual([
    'start',
    'stop',
  ]);
});
