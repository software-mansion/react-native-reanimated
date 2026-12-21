# Setup

All requirements are in peer dependencies, no patches are needed.

Bundle Mode needs Metro 0.87.4 or newer. Fast Refresh of worklet functions also needs `metro-runtime` 0.87.4, or 0.88.2 or newer. An existing app can keep an older version in its lockfile, see [Troubleshooting](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/troubleshooting#unsupported-metro-pathname-inlinebase64).

## Configure Worklet Syntax plugin \{#configure-worklets-plugin}

Enable Bundle Mode in the [Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/about) in your `babel.config.js` file.

You can use either the Babel plugin or the [Oxc plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/oxc). The Oxc plugin doesn't need any options, it supports only Bundle Mode.

### Expo

`babel-preset-expo` already adds the Worklet Syntax plugin on its own, without your options. Turn it off in the preset with both `worklets: false` and `reanimated: false`, so the plugin doesn't run twice. With `worklets: false` alone, the preset still adds the same plugin through `react-native-reanimated/plugin` if you have Reanimated installed.

If your app doesn't have a `babel.config.js` file, create it with `npx expo customize babel.config.js`.

Babel plugin

```javascript {2-4,10,15}
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true
}

module.exports = {
  presets: [
    [
      'babel-preset-expo',
      { worklets: false, reanimated: false },
    ],
  ],
  plugins: [
    ...
    ['react-native-worklets/plugin', workletsPluginOptions],
  ],
};
```

Oxc plugin

```javascript {5,10}
module.exports = {
  presets: [
    [
      'babel-preset-expo',
      { worklets: false, reanimated: false },
    ],
  ],
  plugins: [
    ...
    'react-native-worklets/plugin-oxc/babel',
  ],
};
```

### React Native Community

Babel plugin

```javascript {2-4,12}
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true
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

## Configure Metro

Metro needs special configuration to work seamlessly with Bundle Mode. Modify your `metro.config.js` file:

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

Apply `getBundleModeMetroConfig` **after** merging your Metro settings.

## Final steps

Make sure to clear your Metro bundler's cache to ensure that all the changes are applied correctly.

Expo

```bash
npx expo start --clear
```

React Native Community

```bash
npx react-native start --reset-cache
```

And that's it! You can now happily enjoy the Bundle Mode! You can learn more about using the Bundle Mode [here](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/third-party).

If something doesn't work, see [Troubleshooting](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/troubleshooting).

## Reference

To see how the setup looks in a real project, you can check out the [Bundle Mode Showcase App](https://github.com/software-mansion-labs/Bundle-Mode-showcase-app) repository.
