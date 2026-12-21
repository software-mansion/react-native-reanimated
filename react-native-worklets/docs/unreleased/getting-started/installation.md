# Installation

Check the [compatibility table](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/compatibility) to find the Worklets version that supports your React Native version.

## Step 1: Install the package

Install `react-native-worklets` package from npm:

NPM

```bash
npm install react-native-worklets
```

YARN

```bash
yarn add react-native-worklets
```

## Step 2: Configure your project

The remaining steps depend on how you build your app — pick your framework:

Expo

Run prebuild to update the native code in the `ios` and `android` directories.

NPM

```bash
npx expo prebuild
```

YARN

```bash
yarn expo prebuild
```

Babel plugin

And that's it! The Worklets library is now configured in your Expo project.

Do I need the Worklet Syntax Babel plugin?

Since [Expo SDK 54](https://expo.dev/changelog/sdk-54-beta#notable-breaking-changes), the Expo starter template includes the Worklet Syntax Babel plugin by default, so there's nothing to add. On older SDKs, add `react-native-worklets/plugin` to your `babel.config.js` as described in the React Native Community CLI tab.

To learn more about the plugin go to [Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/about) section.

Oxc plugin

The [Oxc plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/oxc) is a faster Rust port of the Babel plugin. It supports only [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode), which also needs changes in your Metro configuration. To use it, follow the [Bundle Mode setup](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup?worklets-plugin=oxc#configure-worklets-plugin) and select the Oxc plugin there.

### Clear Metro bundler cache (recommended)

NPM

```bash
npx expo start --clear
```

YARN

```bash
yarn expo start --clear
```

React Native Community CLI

Babel plugin

When using [React Native Community CLI](https://github.com/react-native-community/cli), you need to manually add the `react-native-worklets/plugin` plugin to your `babel.config.js`.

```js {7}
module.exports = {
  presets: [
    ... // don't add it here :)
  ],
  plugins: [
    ...
    'react-native-worklets/plugin',
  ],
};
```

The Worklet Syntax Babel plugin comes with several options, you can explore what they are and how to use them in the [Options for Worklet Syntax Babel plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options) section.

Why do I need this?

In short, the Worklet Syntax plugin automatically converts special JavaScript functions (called [worklet functions](https://docs.swmansion.com/react-native-worklets/docs/unreleased/tutorials/concurrency-model#worklet-functions)) to allow them to be passed and run on the [Worklet Runtimes](https://docs.swmansion.com/react-native-worklets/docs/unreleased/concepts/runtimeKinds#worklet-runtime)

To learn more about the plugin go to [Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/about) section.

Oxc plugin

The [Oxc plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/oxc) is a faster Rust port of the Babel plugin. It supports only [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode). To use it, follow the [Bundle Mode setup](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup?worklets-plugin=oxc#configure-worklets-plugin) and select the Oxc plugin there.

### Clear Metro bundler cache (recommended)

NPM

```bash
npm start -- --reset-cache
```

YARN

```bash
yarn start --reset-cache
```

## Bundle Mode

You can find instructions on how to enable Bundle Mode [here](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup).
