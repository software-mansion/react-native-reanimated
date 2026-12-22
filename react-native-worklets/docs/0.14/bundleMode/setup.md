# Setup

To use `react-native-worklets`'s Bundle Mode feature, you need to make the following changes in your repository:

## Configure Worklet Syntax plugin \{#configure-worklets-plugin}

1. **Modify your Babel configuration**. [Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/0.14/worklets-plugin/about) needs to know that it has to prepare your code for the Bundle Mode. This is also the source of truth for your app to know if the Bundle Mode is enabled. In your `babel.config.js` file, add the following:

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

The Oxc plugin doesn't need any options. [`bundleMode`](https://docs.swmansion.com/react-native-worklets/docs/0.14/worklets-plugin/plugin-options#bundlemode) and [`strictGlobal`](https://docs.swmansion.com/react-native-worklets/docs/0.14/worklets-plugin/plugin-options#strictglobal) are always on.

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

```javascript {6,12-16}
const {
  getDefaultConfig,
  mergeConfig,
} = require('@react-native/metro-config');

const { bundleModeMetroConfig } = require('react-native-worklets/bundleMode');

const config = {
  // Your Metro config
};

module.exports = mergeConfig(
  getDefaultConfig(__dirname),
  bundleModeMetroConfig,
  config
);
```

`bundleModeMetroConfig` sets `serializer.polyfillModuleNames`. `mergeConfig` replaces this array, it does not concatenate it. If your Metro config sets `serializer.polyfillModuleNames` too, use `getBundleModeMetroConfig`, which appends to your list:

```javascript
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

## Enable seamless Metro bundling

*This step is optional but highly recommended.*

If you run the app after just executing the above steps, you will see an error "Failed to get the SHA-1 for ...":

This is due to the fact that Bundle Mode isolates each worklet function in a separate module (file) on the fly and the Metro bundler doesn't index these isolated modules in time.

To fix this issue you can do one of the following:

1. Reload the app and Metro a couple of times until Metro picks up all the new modules. You will have to do it each time. Not recommended.
2. Patch `metro` package for it to synchronously index new modules created by Bundle Mode. This is the recommended approach. **This patch does not require building React Native from source**. You can find patching instructions in the [Worklets repository](https://github.com/software-mansion/react-native-reanimated/tree/worklets-0.14-stable/packages/react-native-worklets/bundleMode/patches).

This patch is a temporary workaround until necessary changes are merged into Metro.

## Enable fast refresh on Worklet Runtimes

*This step is optional but highly recommended.*

React Native's Fast Refresh (hot reload) feature doesn't apply to Worklet Runtimes out of the box. Therefore, when you change a worklet function's code you will see an error "\[Worklets] Unable to resolve worklet with hash ...".

This is due to the fact that the Fast Refresh update wasn't sent to the Worklet Runtime and it doesn't know that a new worklet function with the given hash exists.

To fix this issue you can do one of the following:

1. Reload the app on each worklet code change. This virtually defeats the purpose of Fast Refresh. Not recommended.
2. Patch `metro-runtime` package for it to send Fast Refresh updates to Worklet Runtimes. This is the recommended approach. **This patch does not require building React Native from source**. You can find patching instructions in the [Worklets repository](https://github.com/software-mansion/react-native-reanimated/tree/worklets-0.14-stable/packages/react-native-worklets/bundleMode/patches).

This patch is a temporary workaround until necessary changes are merged into Metro.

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

And that's it! You can now happily enjoy the Bundle Mode! You can learn more about using the Bundle Mode [here](https://docs.swmansion.com/react-native-worklets/docs/0.14/bundleMode/usage).

## Reference

To see how the setup looks in a real project, you can check out the [Bundle Mode Showcase App](https://github.com/software-mansion-labs/Bundle-Mode-showcase-app) repository.
