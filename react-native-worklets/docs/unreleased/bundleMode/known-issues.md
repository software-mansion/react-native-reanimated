# Known issues

## High memory usage in development builds

Every Worklet Runtime loads the application bundle. In production builds, this is virtually free. In development, the bundle is sent as source code and evaluated by each Runtime. This allocates a significant amount of memory, which is released only when the Runtime is cleaned up. Allocation size is proportional to the application bundle size. **This often leads to OOM crashes on both simulators and physical devices for larger apps** ([GH issue](https://github.com/software-mansion/react-native-reanimated/issues/9913)).

### Solution

To reduce memory consumption, pass `{ devBytecode: true }` as the second argument to `getBundleModeMetroConfig` from [Configure Metro](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup#configure-metro). This tells Metro to serve the development bundle as Hermes bytecode while keeping Fast Refresh updates in plain JavaScript.

Expo

```diff title="metro.config.js"
-config = getBundleModeMetroConfig(config);
+config = getBundleModeMetroConfig(config, { devBytecode: true });
```

React Native Community

```diff title="metro.config.js"
 module.exports = getBundleModeMetroConfig(
-  mergeConfig(getDefaultConfig(__dirname), config)
+  mergeConfig(getDefaultConfig(__dirname), config),
+  { devBytecode: true }
 );
```

By default, Worklets finds `hermesc` in the `hermes-compiler` package installed with your app's React Native version. If your repository keeps the compiler elsewhere, add `getHermesCompilerPath` to the same options object. The callback receives Metro's project root and must return the absolute path to the compiler executable on the machine running Metro.

```js title="metro.config.js" {3}
config = getBundleModeMetroConfig(config, {
  devBytecode: true,
  getHermesCompilerPath: (projectRoot) => /* path to hermesc */,
});
```

Use a compiler that matches the Hermes Runtime in your app. Restart Metro with a cleared cache after changing the compiler.

The chart shows the median of 6 runs for each variant, with the range between the lowest and highest run as a band. The app is a debug build of our example app (21 MB development bundle) on an iOS simulator, measured by its memory footprint.

| Memory footprint (MB)                         | Median | Mean   | Standard deviation |
| --------------------------------------------- | ------ | ------ | ------------------ |
| JavaScript source, before the first runtime   | 484.7  | 483.3  | 2.4                |
| JavaScript source, after 4 runtimes           | 1089.1 | 1085.3 | 9.7                |
| `devBytecode: true`, before the first runtime | 80.0   | 78.6   | 3.5                |
| `devBytecode: true`, after 4 runtimes         | 122.2  | 121.4  | 1.8                |

### Limitations

React Native DevTools can set breakpoints and step through the generated JavaScript for the initial bytecode bundle. It doesn't automatically load the source map. You can load it manually to debug your original files.

1. In **Sources**, open the bundle and copy the URL after `//# sourceMappingURL=` near the end of the file.
2. Right-click in the editor, choose **Add source map…** and paste the URL.

Inspecting local variables is not yet possible when using bytecode in development builds.
