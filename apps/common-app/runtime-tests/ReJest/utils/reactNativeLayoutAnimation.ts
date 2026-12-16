import { Platform } from 'react-native';

const featureFlags =
  require('react-native/src/private/featureflags/ReactNativeFeatureFlags') as {
    enableLayoutAnimationsOnAndroid: () => boolean;
    enableLayoutAnimationsOnIOS: () => boolean;
    useTraitHiddenOnAndroid: () => boolean;
  };

export function runsReactNativeLayoutAnimation() {
  return Platform.select({
    ios: featureFlags.enableLayoutAnimationsOnIOS,
    android: featureFlags.enableLayoutAnimationsOnAndroid,
    default: () => false,
  })();
}

export function unmountsHiddenSubtrees() {
  return Platform.select({
    ios: () => true,
    android: featureFlags.useTraitHiddenOnAndroid,
    default: () => false,
  })();
}
