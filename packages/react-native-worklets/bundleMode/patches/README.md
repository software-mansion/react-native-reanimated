## Patches for Bundle Mode

Bundle Mode uses virtual modules in Metro 0.87.4 or newer. Development bytecode works without a patch.
The file indexing patches in this directory are for older Worklets releases linked from the versioned documentation.

## What to patch

Only apply the `metro-runtime` 0.88.0 patch to 0.88.0 or 0.88.1 to forward Fast Refresh updates to Worklet Runtimes.
Metro 0.87.4, 0.88.2 and newer ship `HMRClient.addModuleUpdateListener` ([react/metro#2312](https://github.com/react/metro/pull/2312)), which Worklets uses instead. Remove the `metro-runtime` patch when you upgrade to one of these versions.

## Using Yarn Modern (Yarn 2+)

1. Prepare `metro-runtime` for patching.
   ```terminal
   yarn patch metro-runtime
   ```
1. Make a change in the temporary package directory and follow Yarn's instructions to generate a patch.
1. Replace the generated patch contents with the matching `metro-runtime` patch from the `yarn` directory in this repository.
1. Run `yarn install` to apply the patch.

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
1. Copy the matching `metro-runtime` patch from `patch-package/metro-runtime` to the `patches` directory.
1. Run `patch-package` to apply the patches:
   ```terminal
   npx patch-package
   ```

## Using bun

Using bun for patching gives you the benefit of the bun runtime in your project (works with monorepos and `linker=isolated`). Bun's patching method generally works better in bun repos, and doesn't create any issues with transitive dependencies or the bun cache. (You should use the patches in the `patch-package` directory)

1. For Fast Refresh, prepare and patch `metro-runtime`.
   ```terminal
   bun patch metro-runtime
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-runtime/metro-runtime%2B0.88.0.patch | git apply
   bun patch --commit 'node_modules/metro-runtime'
   ```

## Using Yarn Classic (Yarn 1) and patch-package

Instructions here are similar to the npm ones, but you should use Yarn commands instead, i.e. `yarn cache clean` and `yarn dedupe`.

## Contributions

If you're using a different package manager than the ones listed above or if you want to use a different version of React Native, feel free to contribute patches and instructions!
