## Patches for Bundle Mode

To use Bundle Mode in `react-native-worklets` you need to apply several patches. Bundle Mode uses a bunch of APIs which aren't yet available in the React Native ecosystem.

## What to patch

- `metro` - allows for seamless bundling in Bundle Mode.
- `metro` development-bytecode patch - optionally serves full development bundles as Hermes bytecode to reduce development memory usage; see the [Bundle Mode setup guide](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup#reduce-development-memory-usage). This is a second patch for the `metro` package, applied in addition to its Bundle Mode patch.
- `metro-config` - registers the optional development-bytecode setting. Apply its Metro 0.88.0 or 0.88.2 patch only when following the development-memory setup.
- `metro-runtime` - enables Fast Refresh support in Bundle Mode, **only for Metro 0.88.1 and older**. Metro 0.88.2 and newer ship `HMRClient.addModuleUpdateListener` ([react/metro#2312](https://github.com/react/metro/pull/2312)), which Worklets uses instead; do not apply a `metro-runtime` patch there, and remove it when you upgrade, or each Fast Refresh update reaches the Worklet Runtimes twice. React Native 0.89 depends on `metro-runtime` `^0.88.0`, so a fresh install already gets 0.88.2.

## Patching instructions

Based on your package manager you should either use patches from `yarn` directory or `patch-package` directory.

Find the version of `metro` and `metro-runtime` that are a closest match to the ones used in your project. You can find out which versions of packages you have by running `yarn why metro`, `npm why metro`, or `bun why metro --top`.

This versions don't have to match exactly as the patches are usually compatible with multiple versions of the packages.

## Using Yarn Modern (Yarn 2+)

Yarn Modern has a builtin patching functionality. Unfortunately, it cannot auto-apply a patch from a patch file conveniently. The best way to apply patches from this repo using it is:

1. Trigger patch creation for a package, for example:
   ```terminal
   yarn patch metro
   ```
1. For a package that needs one patch, change anything in the temporary package, follow Yarn's instructions to generate a patch, then replace the generated patch contents with the respective patch file from this repository.
1. For Metro 0.88.0 or 0.88.2 with development bytecode, use a different flow: apply both the `yarn/metro` Bundle Mode patch and the `yarn/metro-dev-bytecode` patch to the same temporary Metro directory, then run `yarn patch-commit -s`. This generates one project-local patch containing both independently maintained changes.
1. Run `yarn install` to re-apply the patch.
1. On Metro 0.88.1 and older, follow these steps for `metro-runtime` as well. When enabling development bytecode with Metro 0.88.0 or 0.88.2, also follow them for `metro-config`.

## Using npm and patch-package

Using npm and patch-package is a lot more problematic in patching transitive dependencies. For best effect you should firstly clear your npm cache and dedupe current dependencies. Skipping this step is very likely to lead in massive dependency duplication and the applied patches not picked up correctly.

1. Clear the npm cache and dedupe dependencies:
   ```terminal
   npm cache clean --force
   npm dedupe
   ```
1. Install `patch-package`:
   ```terminal
   npm install patch-package --save-dev
   ```
1. Create `patches` directory in the root of your project.
1. If you're not certain which versions of patches you need to apply, you can run `npm why` to find out which versions of packages you have. For example, to find out which version of `metro` you have, run:
   ```terminal
   npm why metro
   ```
1. Copy the patch files for `metro` and, on Metro 0.88.1 and older, `metro-runtime` to the `patches` directory. When enabling development bytecode with Metro 0.88.0 or 0.88.2, also copy the sequenced development-bytecode patch for `metro` and the `metro-config` patch. `patch-package` applies the `metro` files in sequence-number order. This sequenced pair has been tested with `patch-package` 8.0.0.
1. Run `patch-package` to apply the patches:
   ```terminal
   npx patch-package
   ```

## Using bun

Using bun for patching gives you the benefit of the bun runtime in your project (works with monorepos and `linker=isolated`). Bun's patching method generally works better in bun repos, and doesn't create any issues with transitive dependencies or the bun cache. (You should use the patches in the `patch-package` directory)

1. Create `patches` directory in the project root
1. If you're not certain which versions of patches you need to apply, you can run `bun why --top` to find out which versions of packages you have. For example, to find out which version of `metro` you have, run:
   ```terminal
   bun why metro --top
   ```
1. Run `bun patch` to prep packages:
   ```terminal
   bun patch metro
   ```
   On Metro 0.88.1 and older, also:
   ```terminal
   bun patch metro-runtime
   ```
   When enabling development bytecode with Metro 0.88.0 or 0.88.2, also run:
   ```terminal
   bun patch metro-config
   ```
1. Replace metro version with your version of patch:
   (Change the numbers at the end (0.84.4) to the version of your choice (e.g. 0.82.4)
   ```terminal
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro/metro%2B0.84.4.patch | git apply
   ```
   On Metro 0.88.1 and older, also:
   ```terminal
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-runtime/metro-runtime%2B0.84.4.patch | git apply
   ```
   On Metro 0.88.0 or 0.88.2, the Bundle Mode patch file has a sequence number. Use it instead of the generic Metro patch above, with or without development bytecode (change `0.88.0` to `0.88.2` in each URL for Metro 0.88.2):
   ```terminal
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro/metro%2B0.88.0%2B001%2Bbundle-mode.patch | git apply
   ```
   Only for development bytecode, then apply the separate bytecode patch to the prepared Metro package:
   ```terminal
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-dev-bytecode/metro%2B0.88.0%2B002%2Bdev-bytecode.patch | git apply
   ```
   Then apply the Metro configuration patch:
   ```terminal
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-config/metro-config%2B0.88.0.patch | git apply
   ```
1. Run `bun patch --commit` to commit patches to the repo:
   ```terminal
   bun patch --commit 'node_modules/metro'
   ```
   On Metro 0.88.1 and older, also:
   ```terminal
   bun patch --commit 'node_modules/metro-runtime'
   ```
   When enabling development bytecode with Metro 0.88.0 or 0.88.2, also run:
   ```terminal
   bun patch --commit 'node_modules/metro-config'
   ```

## Using Yarn Classic (Yarn 1) and patch-package

Instructions here are similar to the npm ones, but you should use Yarn commands instead, i.e. `yarn cache clean` and `yarn dedupe`.

## Contributions

If you're using a different package manager than the ones listed above or if you want to use a different version of React Native, feel free to contribute patches and instructions!
