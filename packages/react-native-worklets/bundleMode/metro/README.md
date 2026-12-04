# Worklets build of Metro

Worklets 1.0 needs two Metro features that no Metro release has yet. This folder ships Metro 0.88.0 with both of them, packed as npm tarballs:

| Package         | Change                                                                                                                                   | Upstream                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `metro-runtime` | `HMRClient.addModuleUpdateListener`, so Fast Refresh updates reach Worklet Runtimes.                                                     | [react/metro#2312](https://github.com/react/metro/pull/2312) |
| `metro`         | Serves development bundles as Hermes bytecode when `serializer.unstable_hermesCompilerPath` is set, which cuts Worklet Runtime memory. | [react/metro#2316](https://github.com/react/metro/pull/2316) |
| `metro-config`  | Accepts the `serializer.unstable_hermesCompilerPath` option.                                                                             | [react/metro#2316](https://github.com/react/metro/pull/2316) |

Everything else is the published Metro 0.88.0. The changes are in [`changes/`](./changes), and [`pack.mts`](./pack.mts) builds the tarballs from the published packages.

The tarballs require Metro 0.88.0, which React Native 0.89 uses. Do not use them with another Metro version.

## Install

Replace `metro`, `metro-config` and `metro-runtime` everywhere in your dependency tree, so that exactly one copy of each is installed. Use your package manager's override field; adding the packages as dependencies is not enough, because React Native and Expo depend on them transitively.

1. Download the three tarballs into your project, for example into `vendor/worklets-metro/`:

   ```bash
   mkdir -p vendor/worklets-metro
   for name in metro metro-config metro-runtime; do
     curl -fL -o "vendor/worklets-metro/$name-0.88.0-worklets.1.tgz" \
       "https://github.com/software-mansion/react-native-reanimated/raw/worklets-1.0-stable/packages/react-native-worklets/bundleMode/metro/$name-0.88.0-worklets.1.tgz"
   done
   ```

   Check the downloads against these SHA-256 checksums, for example with `shasum -a 256 vendor/worklets-metro/*.tgz`. The URL follows the `worklets-1.0-stable` branch, so a mismatch means the files were rebuilt; download them again and use the new names and checksums from this README.

   | File                                  | SHA-256                                                            |
   | ------------------------------------- | ------------------------------------------------------------------ |
   | `metro-0.88.0-worklets.1.tgz`         | `7a0660b93d36eceacb688288dcc72e352fa8acd9060aac68b1a79e0f77242a28` |
   | `metro-config-0.88.0-worklets.1.tgz`  | `9e869fc76106e64e82cff103151a91855fe9cf72e64192ce27d97a7e850f22c5` |
   | `metro-runtime-0.88.0-worklets.1.tgz` | `a404b8d8f3fc2a462a1dc362799bfd9856d433d5cedb16d29647b11868e80d32` |

   Commit them. They are about 240 KB in total.

1. Add the overrides for your package manager, listed below.

1. Reinstall the dependencies.

1. Check that each package is installed once, listed below.

1. Restart Metro with `--reset-cache`.

### npm

In `package.json`:

```json
{
  "overrides": {
    "metro": "file:./vendor/worklets-metro/metro-0.88.0-worklets.1.tgz",
    "metro-config": "file:./vendor/worklets-metro/metro-config-0.88.0-worklets.1.tgz",
    "metro-runtime": "file:./vendor/worklets-metro/metro-runtime-0.88.0-worklets.1.tgz"
  }
}
```

Run `npm install`. If `package.json` also lists one of the packages under `dependencies` or `devDependencies`, npm requires the same value there.

### Yarn (Modern and Classic)

In `package.json`:

```json
{
  "resolutions": {
    "metro": "file:./vendor/worklets-metro/metro-0.88.0-worklets.1.tgz",
    "metro-config": "file:./vendor/worklets-metro/metro-config-0.88.0-worklets.1.tgz",
    "metro-runtime": "file:./vendor/worklets-metro/metro-runtime-0.88.0-worklets.1.tgz"
  }
}
```

Run `yarn install`. In a Yarn workspace, put `resolutions` in the root `package.json`.

### pnpm

In `pnpm-workspace.yaml` (pnpm 10 and newer):

```yaml
overrides:
  metro: file:./vendor/worklets-metro/metro-0.88.0-worklets.1.tgz
  metro-config: file:./vendor/worklets-metro/metro-config-0.88.0-worklets.1.tgz
  metro-runtime: file:./vendor/worklets-metro/metro-runtime-0.88.0-worklets.1.tgz
```

With pnpm 9, put the same map in `package.json` under `pnpm.overrides`. Run `pnpm install`.

### Bun

In `package.json`:

```json
{
  "overrides": {
    "metro": "file:./vendor/worklets-metro/metro-0.88.0-worklets.1.tgz",
    "metro-config": "file:./vendor/worklets-metro/metro-config-0.88.0-worklets.1.tgz",
    "metro-runtime": "file:./vendor/worklets-metro/metro-runtime-0.88.0-worklets.1.tgz"
  }
}
```

Run `bun install`.

### Check the install

Each command must show one version of each package, resolved from the tarball:

| Package manager | Command                                                    |
| --------------- | ---------------------------------------------------------- |
| npm             | `npm ls metro metro-config metro-runtime`                  |
| Yarn Modern     | `yarn why metro`, `yarn why metro-config`, `yarn why metro-runtime` |
| Yarn Classic    | `yarn why metro` (and the same for the other two)          |
| pnpm            | `pnpm why metro metro-config metro-runtime`                |
| Bun             | `bun why metro metro-config metro-runtime`                 |

To check the content, `node_modules/metro-runtime/src/modules/HMRClient.js` must contain `addModuleUpdateListener`.

## Steps for coding agents

1. Find the package manager from the lockfile: `package-lock.json` (npm), `yarn.lock` with `.yarnrc.yml` (Yarn Modern), `yarn.lock` without it (Yarn Classic), `pnpm-lock.yaml` (pnpm), `bun.lock` or `bun.lockb` (Bun).
1. Check that the project uses Metro 0.88.0 (React Native 0.89). Stop and report if it does not.
1. Download the tarballs and add the overrides as described above. Keep any existing override entries for other packages.
1. Reinstall with the project's package manager, then run the check above. Report each package that has more than one copy.
1. Tell the user to restart Metro with `--reset-cache`.

## Development bytecode

To serve development bundles as Hermes bytecode, set `serializer.unstable_hermesCompilerPath` in `metro.config.js` to the Hermes compiler that ships with React Native. See [Reduce development memory usage](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup#reduce-development-memory-usage).

Metro keeps one bytecode source map per bundle URL, the one of the latest compile it sent. If two apps load the same bundle from one Metro server at nearly the same time while files change, error stack traces of one of them can point to the wrong lines until it reloads.

## Rebuild the tarballs

1. Change the diffs in `changes/`. They apply to the published package root (`src/...`).
1. Increase `VENDOR_REVISION` in `pack.mts`, so that the file names and package manager caches change.
1. Run `yarn workspace react-native-worklets vendor-metro`. The output is reproducible: the same inputs give byte-identical tarballs.
1. Update the file names in the root `package.json` `resolutions`, and the file names and checksums in this README, then run `yarn install`.
1. CI (`Worklets static checks`) rebuilds the tarballs and fails if they differ from the committed ones.
