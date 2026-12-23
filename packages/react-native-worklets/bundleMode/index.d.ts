declare module 'react-native-worklets/bundleMode' {
  /** @deprecated Use `getBundleModeMetroConfig` instead. */
  export const bundleModeMetroConfig: any;

  /**
   * Enables Bundle Mode in React Native Community and Expo projects.
   *
   * @param config - Your project's Metro configuration. This function updates
   *   it in place.
   * @param options - Optional settings.
   * @returns The updated Metro configuration.
   */
  export function getBundleModeMetroConfig(
    config: any,
    options?: {
      /**
       * Serve full Android and iOS development bundles as Hermes bytecode to
       * reduce memory use on the device. Fast Refresh updates still use
       * JavaScript. Defaults to `false`.
       */
      devBytecode?: boolean;
      /**
       * Return the absolute path to the host's hermesc executable. Receives
       * Metro's project root. By default, Worklets resolves the compiler from
       * the app's React Native installation. Only used with `devBytecode`.
       */
      getHermesCompilerPath?: (projectRoot: string) => string;
      /**
       * Maximum number of bytecode revisions and their source maps that Metro
       * keeps in memory across all clients. Metro evicts the least recently
       * used revision first. Must be a positive safe integer. Defaults to `4`.
       * Only applies when `devBytecode` is enabled.
       */
      maxCachedBundleRevisions?: number;
      /**
       * Leave the Worklets networking module out of release bundles. `fetch`,
       * `XMLHttpRequest`, `WebSocket` and their supporting globals are then not
       * installed on any Worklet Runtime. The RN Runtime is not affected.
       * Development bundles keep networking, because lazy chunks need it.
       * Defaults to `false`.
       */
      disableNetworking?: boolean;
    }
  ): any;
}
