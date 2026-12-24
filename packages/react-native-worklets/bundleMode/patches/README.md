## Patches for Bundle Mode

### Worklets 0.15

[Bundle Mode in Worklets 0.15](../../README.md#worklets-015) uses Metro virtual modules. You can skip this directory.

When upgrading from file-based Bundle Mode, remove the Worklets patches for `metro` and `metro-runtime` and their package manager registrations. Reinstall dependencies, apply `getBundleModeMetroConfig` after merging your Metro settings and clear the Metro cache.

If Fast Refresh fails on Metro 0.88.0 or 0.88.1, upgrade both `metro` and `metro-runtime` to 0.88.2. The old `metro-runtime` patch cannot enable Fast Refresh in Worklets 0.15.

### Worklets 0.14 and older

The `metro` patch lets Metro index newly generated worklet files. The `metro-runtime` patch forwards Fast Refresh updates to Worklet Runtimes.

Use the [patch table and installation instructions on `worklets-0.14-stable`](https://github.com/software-mansion/react-native-reanimated/tree/worklets-0.14-stable/packages/react-native-worklets/bundleMode/patches#patching-instructions). Select the patch for each package separately. For example, Metro 0.88.2 uses the 0.87.1 patch for `metro` and the 0.88.2 patch for `metro-runtime`.
