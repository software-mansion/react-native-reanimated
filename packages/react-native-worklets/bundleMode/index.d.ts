declare module 'react-native-worklets/bundleMode' {
  /** Use in React Native Community projects. */
  export const bundleModeMetroConfig: any;
  export interface BundleModeMetroConfigOptions {
    /**
     * Leaves the Worklets `XMLHttpRequest` out of the bundle. `XMLHttpRequest`
     * and `fetch` are then not installed on Worklet Runtimes. The RN Runtime is
     * not affected.
     *
     * @default false
     */
    disableXMLHttpRequest?: boolean;
  }
  /** Use in Expo projects. */
  export function getBundleModeMetroConfig(
    config: any,
    options?: BundleModeMetroConfigOptions
  ): any;
}
