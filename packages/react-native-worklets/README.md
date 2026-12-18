<img src="https://github.com/user-attachments/assets/41b37472-e55a-4c54-9064-31258e03870c" alt="React Native Worklets by Software Mansion" width="100%">

[![Ad](https://swm-delivery.com/www/images/zone-gh-react-native-worklets-1?n=1)](https://swm-delivery.com/www/delivery/ck-slug.php?zoneid=zone-gh-react-native-worklets-1\&n=1)
[![Ad](https://swm-delivery.com/www/images/zone-gh-react-native-worklets-2?n=1)](https://swm-delivery.com/www/delivery/ck-slug.php?zoneid=zone-gh-react-native-worklets-2\&n=1)
[![Ad](https://swm-delivery.com/www/images/zone-gh-react-native-worklets-3?n=1)](https://swm-delivery.com/www/delivery/ck-slug.php?zoneid=zone-gh-react-native-worklets-3\&n=1)

### The React Native multithreading library

React Native Worklets is a library that allows you to run JavaScript code in parallel on multiple threads and runtimes, without writing any native code.

## Nightly CI state

[![NPM Worklets publish \[Nightly\]](https://github.com/software-mansion/react-native-reanimated/actions/workflows/npm-worklets-publish.yml/badge.svg)](https://github.com/software-mansion/react-native-reanimated/actions/workflows/npm-worklets-publish.yml)
[![Expo DevClient build check](https://github.com/software-mansion/react-native-reanimated/actions/workflows/expo-devclient-build-check-nightly.yml/badge.svg)](https://github.com/software-mansion/react-native-reanimated/actions/workflows/expo-devclient-build-check-nightly.yml)
[![URL validation](https://github.com/software-mansion/react-native-reanimated/actions/workflows/url-validation-nightly.yml/badge.svg)](https://github.com/software-mansion/react-native-reanimated/actions/workflows/url-validation-nightly.yml)

## Installation

Check [which Worklets version supports your React Native version](https://docs.swmansion.com/react-native-worklets/docs/guides/compatibility/) and follow the [installation guide](https://docs.swmansion.com/react-native-worklets/docs/getting-started/installation/) for Expo or React Native Community CLI.

## Bundle Mode

Bundle Mode gives worklet functions access to your JavaScript bundle. To use a third-party library, add its exact import path to `importForwarding.moduleNames` and use a named or default import. Libraries that load React Native must run on the RN Runtime.

### Worklets 0.15

[Set up Bundle Mode](https://github.com/software-mansion/react-native-reanimated/blob/93ba8fda3a9c0cec29ec79bc845879f0f5a02878/docs/docs-worklets/docs/bundleMode/setup.mdx) with Metro 0.87.4 or newer and a transformer that supports virtual modules. No Metro patches are needed.

1. Set `bundleMode: true` on `react-native-worklets/plugin`, or use `react-native-worklets/plugin-oxc/babel`, which always enables Bundle Mode. On Expo, set both `worklets: false` and `reanimated: false` on `babel-preset-expo` so it doesn't add a second plugin.
1. Apply `getBundleModeMetroConfig` from `react-native-worklets/bundleMode` after merging your Metro settings.
1. If you're upgrading from file-based Bundle Mode, remove the Worklets patches for `metro` and `metro-runtime` before reinstalling dependencies. Remove the corresponding `patch:` entries from Yarn's `resolutions` or the matching `patchedDependencies` entries in pnpm or Bun. If you use `patch-package`, keep its install script if other patches depend on it.
1. Clear the Metro cache with `npx expo start --clear` or `npx react-native start --reset-cache`. On iOS or Android, [`isBundleModeEnabled()`](https://docs.swmansion.com/react-native-worklets/docs/utility/isBundleModeEnabled/) should return `true`.

For Fast Refresh on Worklet Runtimes, use matching versions of `metro` and `metro-runtime` (0.87.4 or 0.88.2 and later). On 0.88.0 and 0.88.1, reload the app after editing a worklet.

### Worklets 0.10–0.14

These releases generate files for worklet functions. Follow the setup guide for Worklets [0.10–0.12](https://docs.swmansion.com/react-native-worklets/docs/0.10-0.12/bundleMode/setup/), [0.13](https://docs.swmansion.com/react-native-worklets/docs/0.13/bundleMode/setup/) or [0.14](https://github.com/software-mansion/react-native-reanimated/blob/main/docs/docs-worklets/versioned_docs/version-0.14/bundleMode/setup.mdx). See the [patch instructions](https://github.com/software-mansion/react-native-reanimated/tree/worklets-0.14-stable/packages/react-native-worklets/bundleMode/patches) for seamless bundling and Fast Refresh.

## Documentation

Check out our dedicated documentation page for info about this library, API reference and more: [https://docs.swmansion.com/react-native-worklets/](https://docs.swmansion.com/react-native-worklets/)

## License

Worklets library is licensed under [The MIT License](LICENSE).

## Community Discord

[Join the Software Mansion Community Discord](https://discord.swmansion.com) to chat about Worklets or other Software Mansion libraries.

## Worklets are created by Software Mansion

Since 2012 [Software Mansion](https://swmansion.com) is a software agency with experience in building web and mobile apps. We are Core React Native Contributors and experts in dealing with all kinds of React Native issues. We can help you build your next dream product – [Hire us](https://swmansion.com/contact/projects?utm_source=reanimated\&utm_medium=readme).
