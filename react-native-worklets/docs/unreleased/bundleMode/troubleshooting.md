# Troubleshooting

This page covers problems with the Bundle Mode [setup](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup). For other errors, see the general [Troubleshooting](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting) page.

If you changed your Babel configuration, clear the Metro cache before you try anything else. React Native Community CLI can keep serving the old output.

Expo

```bash
npx expo start --clear
```

React Native Community

```bash
npx react-native start --reset-cache
```

## Bundling errors

### Virtual modules are not enabled

**Problem:** The Worklet Syntax plugin runs in Bundle Mode, but Metro doesn't use the Bundle Mode configuration. This happens when you don't call `getBundleModeMetroConfig` in `metro.config.js`, or when a config that you merge later overrides it.

**Solution:** Call `getBundleModeMetroConfig` last, on the complete config, as shown in [Configure Metro](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup#configure-metro). Don't set `unstable_allowVirtualModules` by hand, even though the error suggests it. Bundle Mode needs the other settings from `getBundleModeMetroConfig` too.

### Unsupported 'metro:' pathname: inline;base64

**Problem:** Your Metro version is too old. Bundle Mode needs Metro 0.87.4 or newer. You can also get this error when `metro` in your `package.json` is new enough, but another package brings its own, older copy.

**Solution:** List all installed copies of Metro:

NPM

```bash
npm ls metro
```

YARN

```bash
yarn why metro
```

Upgrade the packages that bring the older version. If you pinned `metro` with `overrides` or `resolutions`, update or remove the pin.

### Duplicate plugin/preset detected

**Problem:** The Worklet Syntax plugin is listed more than once in `babel.config.js`. `react-native-reanimated/plugin` is the same plugin as `react-native-worklets/plugin`, so you can't list both.

**Solution:** Keep only one entry.

### .bundleMode is not a valid Plugin property

**Problem:** The plugin and its options are two separate entries of the `plugins` array.

**Solution:** Wrap them in an array of their own:

```diff title="babel.config.js"
 plugins: [
-  'react-native-worklets/plugin', { bundleMode: true },
+  ['react-native-worklets/plugin', { bundleMode: true }],
 ],
```

### Unknown option: .name

**Problem:** The Worklet Syntax plugin is in the `presets` array of `babel.config.js`.

**Solution:** Move it to `plugins`.

### Cannot find module 'babel-preset-expo'

**Problem:** You created `babel.config.js` by hand and `babel-preset-expo` isn't installed in your project.

**Solution:** Run `npx expo install babel-preset-expo`.

### Cannot set properties of undefined (setting 'createModuleIdFactory')

**Problem:** `getBundleModeMetroConfig` received a config without the framework's defaults.

**Solution:** Pass it the result of `getDefaultConfig`, or your config merged with it.

### Failed to apply patch for package metro

**Problem:** Your project still has the Metro patches that older versions of Worklets required.

**Solution:** Remove the patches for `metro` and `metro-runtime` that you added for Bundle Mode, and reinstall your dependencies. Worklets no longer needs them.

### spawn hermesc ENOENT

**Problem:** You enabled [`devBytecode`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/known-issues#solution), but Worklets can't find the Hermes compiler. The error shows up in the app and not in the Metro terminal.

**Solution:** Check the path that your `getHermesCompilerPath` returns. It must be an absolute path to a file that exists on the machine running Metro.

## Runtime errors

### Property 'require' doesn't exist

**Problem:** Bundle Mode is off, so a worklet function that uses an import fails. There is no other error, because your app runs in [Legacy Eval Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode#legacy-eval-mode). You can check this with [`isBundleModeEnabled`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/utility/isBundleModeEnabled).

With Expo, don't rely on the Bundle Mode message in the terminal. It can show up even when the plugin isn't configured.

**Solution:** Pass `bundleMode: true` to the plugin, as shown in [Configure Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup#configure-worklets-plugin), and clear the Metro cache.

### Failed to load the bundle on the UI Runtime. Reason: Requiring unknown module

**Problem:** Your Metro config overrides `serializer.createModuleIdFactory` after `getBundleModeMetroConfig` set it.

**Solution:** Merge your config first and call `getBundleModeMetroConfig` last:

Expo

```diff title="metro.config.js"
 let config = getDefaultConfig(__dirname);
-config = getBundleModeMetroConfig(config);
 config.serializer.createModuleIdFactory = myModuleIdFactory;
+config = getBundleModeMetroConfig(config);
```

React Native Community

```diff title="metro.config.js"
-module.exports = mergeConfig(
-  getBundleModeMetroConfig(getDefaultConfig(__dirname)),
-  config
-);
+module.exports = getBundleModeMetroConfig(
+  mergeConfig(getDefaultConfig(__dirname), config)
+);
```

`getBundleModeMetroConfig` replaces your `createModuleIdFactory`, because Bundle Mode needs its own module IDs.

### Requiring unknown module at launch

**Problem:** If the error appears at launch and doesn't mention the UI Runtime, your `serializer.processModuleFilter` may remove worklet functions from the bundle. Bundle Mode puts them in virtual modules, whose paths start with `virtual:`. The merge order doesn't matter here.

**Solution:** Keep these modules in your filter:

```js title="metro.config.js"
processModuleFilter: (module) =>
  module.path.startsWith('virtual:') || myFilter(module),
```

### Unable to resolve module ./.expo/.virtual-metro-entry

**Problem:** Your Metro config lost the `server.rewriteRequestUrl` function from Expo. This happens when you call `getBundleModeMetroConfig` without Expo's default config, or when you replace `rewriteRequestUrl` with your own function.

**Solution:** Pass the result of `getDefaultConfig` from `expo/metro-config` to `getBundleModeMetroConfig`. If you need your own `rewriteRequestUrl`, call Expo's function inside it.

### Unable to resolve worklet with hash

**Problem:** A Worklet Runtime doesn't have the worklet function that you want to run.

**Solution:** It depends on when you see the error.

1. **After you edit a worklet function:** your `metro-runtime` can't send Fast Refresh updates to Worklet Runtimes. Upgrade `metro` and `metro-runtime` to 0.87.4, or to 0.88.2 or newer. Versions 0.88.0 and 0.88.1 don't support it. Until you upgrade, reload the app after editing a worklet function.
2. **After you turn Bundle Mode on or off:** clear the Metro cache.
3. **When the worklet function comes from a lazily loaded module:** see the [limitations of lazy chunks](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/lazy-chunks#limitations).

### Cannot read property 'bytecode' of undefined

**Problem:** Part of your code wasn't transformed by the Worklet Syntax plugin in Bundle Mode. Either the plugin is missing from `babel.config.js`, or Metro serves old output from its cache.

**Solution:** Check the [plugin configuration](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/setup#configure-worklets-plugin) and clear the Metro cache.

## Third-party libraries

### Tried to synchronously call a Remote Function \{#remote-function-from-a-library}

**Problem:** You call a function from a library that isn't on the allow-list. The same error appears when you call your own function that isn't a worklet function, which is described [here](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#tried-to-synchronously-call-a-remote-function).

**Solution:** Add the library to [`importForwarding.moduleNames`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/third-party). Use named or default imports. Namespace imports (`import * as lib`) are not forwarded.

### Accessing \_\_fbBatchedBridgeConfig is not allowed on Worklet Runtimes

**Problem:** A worklet function loads `react-native`, directly or through a library on the allow-list. In production builds the message is `__fbBatchedBridgeConfig is not set, cannot invoke native modules`.

**Solution:** Remove that library from `importForwarding.moduleNames`. Libraries that use React Native can't run on a Worklet Runtime. Call them on the RN Runtime with [`scheduleOnRN`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/scheduleOnRN) instead.
