# Setup

Bundle Mode requires Metro 0.87.4 or newer and a transformer that supports virtual modules.
You can use Metro 0.87.4 with React Native 0.87 or 0.88.
Install `metro` as a direct dependency of your app at the version used by your CLI to satisfy the Worklets peer dependency.
The Babel and Oxc plugins pass worklets directly to Metro through `metro:inline`.
If you're upgrading from file-based Bundle Mode, remove the Metro file indexing patch and clear Metro's cache.

## Configure Worklet Syntax plugin \{#configure-worklets-plugin}

1. **Modify your Babel configuration**. [Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/about) needs to know that it has to prepare your code for the Bundle Mode. This is also the source of truth for your app to know if the Bundle Mode is enabled. In your `babel.config.js` file, add the following:

Babel plugin

```javascript {2-5,13}
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true,
  strictGlobal: true, // optional, but recommended
}

module.exports = {
  presets: [
    ... // don't add it here :)
  ],
  plugins: [
    ...
    ['react-native-worklets/plugin', workletsPluginOptions],
  ],
};
```

Oxc plugin

The Oxc plugin doesn't need any options. [`bundleMode`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#bundlemode) and [`strictGlobal`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#strictglobal) are always on.

```javascript {7}
module.exports = {
  presets: [
    ... // don't add it here :)
  ],
  plugins: [
    ...
    'react-native-worklets/plugin-oxc/babel',
  ],
};
```

If you use Expo, `babel-preset-expo` already adds the Worklet Syntax plugin on its own, without your options. With Reanimated installed, it adds the same plugin through `react-native-reanimated/plugin`. Turn both off in the preset, so the plugin doesn't run twice:

```javascript
presets: [
  ['babel-preset-expo', { worklets: false, reanimated: false }],
],
```

## Configure Metro

2. **Modify your Metro configuration**. Metro needs to be configured to pre-load Bundle Mode entry points into your JavaScript bundle. In your `metro.config.js` file, apply the config required for the bundle mode. For example:

Expo

```javascript {3,10}
// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require("expo/metro-config");
const { getBundleModeMetroConfig } = require("react-native-worklets/bundleMode");

/** @type {import('expo/metro-config').MetroConfig} */
let config = getDefaultConfig(__dirname);

// Your modifications to the config

config = getBundleModeMetroConfig(config);

module.exports = config;
```

React Native Community

```javascript {6,12-14}
const {
  getDefaultConfig,
  mergeConfig,
} = require('@react-native/metro-config');

const { getBundleModeMetroConfig } = require('react-native-worklets/bundleMode');

const config = {
  // Your Metro config
};

module.exports = getBundleModeMetroConfig(
  mergeConfig(getDefaultConfig(__dirname), config)
);
```

Apply `getBundleModeMetroConfig` after merging your Metro settings so Worklets uses the final `projectRoot` and `server.unstable_serverRoot` for Fast Refresh.

## Enable fast refresh on Worklet Runtimes

*This step is optional but highly recommended.*

By default, Fast Refresh updates only the React Native Runtime.
When a Worklet Runtime tries to load an updated worklet, it may throw `[Worklets] Unable to resolve worklet with hash ...`.

To forward updates to Worklet Runtimes, check your Metro version:

Metro 0.87.4, 0.88.2 and newer

No patch is needed. `metro-runtime` 0.87.4 and 0.88.2 have `HMRClient.addModuleUpdateListener` ([react/metro#2312](https://github.com/react/metro/pull/2312)), which Worklets uses to send Fast Refresh updates to Worklet Runtimes. React Native 0.89 depends on `metro-runtime` `^0.88.0`, so a fresh install already gets it.

If you applied the `metro-runtime` patch on an older Metro, remove it when you upgrade. It does not apply to these versions, so your package manager reports a patch error until you remove it.

Metro 0.88.0 and 0.88.1

Apply the [`metro-runtime` patch](https://github.com/software-mansion/react-native-reanimated/tree/main/packages/react-native-worklets/bundleMode/patches). It does not require building React Native from source. Without the patch, reload the app after editing a worklet.

## Reduce development memory usage

*This step is optional and experimental.*

Every Worklet Runtime loads the application bundle. In production builds, this is virtually free. In development, however, the bundle is sent as source code and evaluated by each Runtime. The evaluation causes a persistent increase in memory consumption for each Runtime, proportional to the bundle size. This **often leads to OOM crashes on both simulators and physical devices for larger apps** ([GH issue](https://github.com/software-mansion/react-native-reanimated/issues/9913)).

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

By default, Worklets finds `hermesc` in the `hermes-compiler` package installed with your app's React Native version. If your repository keeps the compiler elsewhere, add `getHermesCompilerPath` to the same options object. The callback receives Metro's project root and must return the absolute path to the compiler executable on the machine running Metro. This example uses a `hermesc` binary in the project's `tools` directory.

```javascript
const options = {
  devBytecode: true,
  getHermesCompilerPath: (projectRoot) =>
    require('node:path').join(projectRoot, 'tools', 'hermesc'),
};
```

Use a compiler that matches the Hermes Runtime in your app. Restart Metro with a cleared cache after changing the compiler.

React Native DevTools can set breakpoints and step through the generated JavaScript for the initial bytecode bundle. It doesn't automatically load the source map. You can load it manually to debug your original files.

1. In **Sources**, open the bundle and copy the URL after `//# sourceMappingURL=` near the end of the file.
2. Right-click in the editor, choose **Add source map…** and paste the URL.

The URL belongs to that bundle revision. If Metro has evicted it, reload the app and use the new bundle's URL. To inspect local variables or debug when DevTools can't reach the bundle URL, disable `devBytecode`, restart Metro and reload the app.

## Final steps

Make sure to clear your Metro bundler's cache to ensure that all the changes are applied correctly.

NPM

```bash
npm start -- --reset-cache
```

YARN

```bash
yarn start --reset-cache
```

And that's it! You can now happily enjoy the Bundle Mode! You can learn more about using the Bundle Mode [here](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/usage).

## Reference

To see how the setup looks in a real project, you can check out the [Bundle Mode Showcase App](https://github.com/software-mansion-labs/Bundle-Mode-showcase-app) repository.
