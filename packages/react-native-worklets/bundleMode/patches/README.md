## Patches for Bundle Mode

Bundle Mode uses Metro virtual modules in React Native 0.89 with Metro 0.88.
Fast Refresh and development bytecode are optional and independent.
The file indexing patches in this directory are for older Worklets releases linked from the versioned documentation.

## What to patch

- `metro` development-bytecode patch - optionally serves full development bundles as Hermes bytecode to reduce development memory usage. See the [Bundle Mode setup guide](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup#reduce-development-memory-usage).
- `metro-config` - registers the optional development-bytecode setting. Apply its Metro 0.88.0 or 0.88.2 patch only when following the development-memory setup.
- `metro-runtime` - enables Fast Refresh support in Bundle Mode, **only for Metro 0.88.0, 0.88.1, and 0.87.3 and older**. Metro 0.87.4, 0.88.2 and newer ship `HMRClient.addModuleUpdateListener` ([react/metro#2312](https://github.com/react/metro/pull/2312)), which Worklets uses instead. Remove the `metro-runtime` patch when you upgrade.

## Patching instructions

Choose the patch format for your package manager and check the installed package versions with `yarn why`, `npm why` or `bun why --top`.
With React Native 0.89, use the patches that match your Metro version, 0.88.0 or 0.88.2.

## Using Yarn Modern (Yarn 2+)

Yarn Modern has a builtin patching functionality. Unfortunately, it cannot auto-apply a patch from a patch file conveniently. The best way to apply patches from this repo using it is:

1. Trigger patch creation for a package, for example:
   ```terminal
   yarn patch metro
   ```
1. Change anything in the temporary package, follow Yarn's instructions to generate a patch, then replace the generated patch contents with the respective patch file from this repository.
1. Run `yarn install` to re-apply the patch.
1. If your Metro version needs the `metro-runtime` patch, follow these steps for it as well. When enabling development bytecode with Metro 0.88.0 or 0.88.2, also follow them for `metro-config`.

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
1. Copy the selected patches to the `patches` directory. For development bytecode, rename `metro+<version>+002+dev-bytecode.patch` to `metro+<version>.patch`, for example `metro+0.88.2.patch`.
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
1. For Fast Refresh on Metro 0.88.0 or 0.88.1, prepare and patch `metro-runtime`.
   ```terminal
   bun patch metro-runtime
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-runtime/metro-runtime%2B0.88.0.patch | git apply
   bun patch --commit 'node_modules/metro-runtime'
   ```
1. For development bytecode, prepare and patch both `metro` and `metro-config`. On Metro 0.88.0, change `0.88.2` to `0.88.0` in both URLs.
   ```terminal
   bun patch metro
   bun patch metro-config
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-dev-bytecode/metro%2B0.88.2%2B002%2Bdev-bytecode.patch | git apply
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-config/metro-config%2B0.88.2.patch | git apply
   bun patch --commit 'node_modules/metro'
   bun patch --commit 'node_modules/metro-config'
   ```

## Using Yarn Classic (Yarn 1) and patch-package

Instructions here are similar to the npm ones, but you should use Yarn commands instead, i.e. `yarn cache clean` and `yarn dedupe`.

## Contributions

If you're using a different package manager than the ones listed above or if you want to use a different version of React Native, feel free to contribute patches and instructions!
