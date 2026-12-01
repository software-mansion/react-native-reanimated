## Patches for Bundle Mode

Bundle Mode needs one patch: `metro-runtime`. It forwards Fast Refresh updates to Worklet Runtimes, so worklets pick up your code changes without a full reload. Without the patch, a changed worklet fails with "Unable to resolve worklet from module ..." until you reload the app.

The patch is a temporary workaround until Metro lets libraries listen to Fast Refresh updates.

## Patching instructions

Based on your package manager you should either use patches from `yarn` directory or `patch-package` directory.

Find the version of `metro-runtime` that is the closest match to the one used in your project. You can find out which version you have by running `yarn why metro-runtime`, `npm why metro-runtime`, or `bun why metro-runtime --top`.

The versions don't have to match exactly, as the patches are usually compatible with multiple versions of the package.

## Using Yarn Modern (Yarn 2+)

Yarn Modern has a builtin patching functionality. Unfortunately, it cannot auto-apply a patch from a patch file conveniently. The best way to apply patches from this repo using it is:

1. Trigger the patch creation:
   ```terminal
   yarn patch metro-runtime
   ```
1. Following the instructions provided by Yarn change anything in the patched package.
1. Following the instructions provided by Yarn generate a patch and necessary resolutions based on your changes.
1. Replace the generated patch contents with the contents of the respective patch file.
1. Run `yarn install` to re-apply the patch.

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
1. If you're not certain which version of the patch you need to apply, run `npm why` to find out which version of `metro-runtime` you have:
   ```terminal
   npm why metro-runtime
   ```
1. Copy the patch file for `metro-runtime` to the `patches` directory.
1. Run `patch-package` to apply the patch:
   ```terminal
   npx patch-package
   ```

## Using bun

Using bun for patching gives you the benefit of the bun runtime in your project (works with monorepos and `linker=isolated`). Bun's patching method generally works better in bun repos, and doesn't create any issues with transitive dependencies or the bun cache. (You should use the patches in the `patch-package` directory)

1. Create `patches` directory in the project root
1. If you're not certain which version of the patch you need to apply, run `bun why --top` to find out which version of `metro-runtime` you have:
   ```terminal
   bun why metro-runtime --top
   ```
1. Run `bun patch` to prep the package:
   ```terminal
   bun patch metro-runtime
   ```
1. Apply the patch for your version (change the version at the end of the URL, e.g. `0.88.0`):
   ```terminal
   curl -L https://github.com/software-mansion/react-native-reanimated/raw/main/packages/react-native-worklets/bundleMode/patches/patch-package/metro-runtime/metro-runtime%2B0.88.0.patch | git apply
   ```
1. Run `bun patch --commit` to commit the patch to the repo:
   ```terminal
   bun patch --commit 'node_modules/metro-runtime'
   ```

## Using Yarn Classic (Yarn 1) and patch-package

Instructions here are similar to the npm ones, but you should use Yarn commands instead, i.e. `yarn cache clean` and `yarn dedupe`.

## Contributions

If you're using a different package manager than the ones listed above or if you want to use a different version of React Native, feel free to contribute patches and instructions!
