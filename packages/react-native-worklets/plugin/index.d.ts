export interface PluginOptions {
  /**
   * Functions from libraries and from your own code whose callbacks the
   * plugin turns into worklets without the `'worklet'` directive.
   *
   * Libraries expose their config object, for example
   * `require('react-native-reanimated/autoworkletization')`. The configs add
   * up. The Worklets' own functions, such as `scheduleOnUI`, are always
   * included.
   *
   * {@link https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#autoworkletization}
   *
   * - Defaults to an empty array `[]`.
   */
  autoworkletization?: AutoworkletizationConfig[];
  /**
   * Configures [import
   * forwarding](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/importForwarding/)
   * for the Bundle Mode.
   *
   * {@link https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#importforwarding}
   */
  /**
   * Turns off the warning that the plugin prints when an
   * `importForwarding.relativePaths` entry has only common folder names, such
   * as `'src'` or `'app/src'`. Such a path can also match folders inside
   * packages in `node_modules`.
   *
   * {@link https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#silencedangerouspathswarning}
   *
   * - Defaults to `false`.
   */
  silenceDangerousPathsWarning?: boolean;
  importForwarding?: {
    /**
     * Modules in this list are forwarded as imports inside worklets.
     *
     * The module name has to be an exact match. With `'my-library'` in the
     * list, imports from `'my-library/some-file'` aren't forwarded. Add
     * `'my-library/some-file'` to the list to forward them too.
     *
     * Only named and default imports are forwarded. Namespace imports such
     * as `import * as lib from 'my-library'` are captured from the closure
     * instead.
     *
     * {@link https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#importforwardingmodulenames}
     *
     * - Defaults to an empty array `[]`.
     */
    moduleNames?: string[];
    /**
     * List of paths used to determine which modules should forward their
     * relative imports inside worklets.
     *
     * If a module's path matches any of the provided paths, all relative
     * imports inside that module's worklets will be forwarded.
     *
     * Use this instead of {@link moduleNames} when you want to forward
     * relative imports (like `'./utils'`) from a specific package, without
     * affecting identically-named relative imports in other packages.
     *
     * A path matches a sequence of whole path segments (folder names and
     * the file name) anywhere in the module's path. For a module in
     * `node_modules`, only the part after the last `node_modules` is
     * compared. A common name such as `'src'` therefore also matches
     * packages with a `src` folder, for example
     * `react-native-reanimated/src`. Use a sequence of segments that only
     * your code has, and check that it does not occur in the paths of your
     * dependencies.
     *
     * {@link https://docs.swmansion.com/react-native-worklets/docs/worklets-plugin/plugin-options/#importforwardingrelativepaths}
     *
     * - Defaults to an empty array `[]`.
     */
    relativePaths?: string[];
  };
}
export interface AutoworkletizationConfig {
  /**
   * Maps a function name to the indices of the arguments that become
   * worklets. The function is matched by its name, not by the module it comes
   * from.
   */
  functions?: Record<string, Record<number, WorkletArgument>>;
  /**
   * Callbacks passed to methods in a call chain, for example
   * `Gesture.Tap().onEnd(callback)`.
   */
  chains?: AutoworkletizationChain[];
}
export interface AutoworkletizationChain {
  /**
   * What the chain starts with. `'FadeIn'` matches `FadeIn` and `new
   * FadeIn()`, `'Gesture.Tap'` matches `Gesture.Tap()`.
   */
  roots: string[];
  /** Names of the methods whose function arguments become worklets. */
  callbacks: string[];
}
/**
 * - `'function'` - the argument is a function that becomes a worklet.
 * - `'object'` - all functions in the object become worklets.
 * - `'functionOrObject'` - either of the above.
 * - `{ keys }` - the functions under these keys become worklets. The object has
 *   to be written inline in the call. `'all'` stands for every key and, unlike
 *   `'object'`, allows spreads, which it skips.
 */
export type WorkletArgument =
  | 'function'
  | 'object'
  | 'functionOrObject'
  | {
      keys: string[] | 'all';
    };
