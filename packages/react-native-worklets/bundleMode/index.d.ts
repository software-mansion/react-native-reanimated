declare module 'react-native-worklets/bundleMode' {
  /** @deprecated Use `getBundleModeMetroConfig` instead. */
  export const bundleModeMetroConfig: any;
  /** Apply to your Metro config, in React Native Community and Expo projects. */
  export function getBundleModeMetroConfig(
    config: any,
    options?: { devBytecode?: boolean; maxCachedBundleRevisions?: number }
  ): any;
}
