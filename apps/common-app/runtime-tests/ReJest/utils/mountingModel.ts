const featureFlags =
  require('react-native/src/private/featureflags/ReactNativeFeatureFlags') as {
    enableAccumulatedUpdatesInRawPropsAndroid: () => boolean;
  };

// Without accumulated raw props, Android takes each React commit to the mount on its own. With them, the commits of
// one JS task reach the mount as one transaction.
export function mountsEachReactCommit() {
  return !featureFlags.enableAccumulatedUpdatesInRawPropsAndroid();
}
