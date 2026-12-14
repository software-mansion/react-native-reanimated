# Worklets build of Metro

## Fast Refresh on Worklet Runtimes

Worklets 1.0 forwards Fast Refresh updates to Worklet Runtimes through `HMRClient.addModuleUpdateListener` from `metro-runtime`. Metro 0.88.2 and newer ship it ([react/metro#2312](https://github.com/react/metro/pull/2312)), so no patch and no tarball is needed. React Native 0.89 depends on `metro-runtime` `^0.88.0`, so a fresh install gets it. An older lockfile can still hold 0.88.0 or 0.88.1. Update it with `npm update` (npm), `yarn up -R metro metro-config metro-runtime` (Yarn Modern), `yarn upgrade` (Yarn Classic) or `pnpm update --depth 100 metro metro-config metro-runtime` (pnpm). `bun update` does not reach packages that the app only gets through other packages; with Bun, add `"overrides": {"metro": "0.88.2", "metro-config": "0.88.2", "metro-runtime": "0.88.2"}` to `package.json` and run `bun install`.

## Development bytecode (optional)

This folder ships Metro 0.88.2 with one more feature, packed as npm tarballs: development bundles served as Hermes bytecode, which cuts Worklet Runtime memory in development.

| Package        | Change                                                                                                                         | Upstream                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| `metro`        | Serves development bundles as Hermes bytecode when `serializer.unstable_hermesCompilerPath` is set.                             | [react/metro#2316](https://github.com/react/metro/pull/2316) |
| `metro-config` | Accepts the `serializer.unstable_hermesCompilerPath` option.                                                                   | [react/metro#2316](https://github.com/react/metro/pull/2316) |

Everything else is the published Metro 0.88.2. The changes are in [`changes/`](./changes), and [`pack.mts`](./pack.mts) builds the tarballs from the published packages. The tarballs require Metro 0.88.2; do not use them with another Metro version.

To turn the feature on, set `serializer.unstable_hermesCompilerPath` in `metro.config.js` to the Hermes compiler that ships with React Native. See [Reduce development memory usage](https://docs.swmansion.com/react-native-worklets/docs/bundleMode/setup#reduce-development-memory-usage).

Metro keeps one bytecode source map per bundle URL, the one of the latest compile it sent. If two apps load the same bundle from one Metro server at nearly the same time while files change, error stack traces of one of them can point to the wrong lines until it reloads.

## Install the tarballs

Replace `metro` and `metro-config` everywhere in your dependency tree, so that exactly one copy of each is installed. Use your package manager's override field; adding the packages as dependencies is not enough, because React Native and Expo depend on them transitively.

1. Download the two tarballs into your project, for example into `vendor/worklets-metro/`:

   ```bash
   mkdir -p vendor/worklets-metro
   for name in metro metro-config; do
     curl -fL -o "vendor/worklets-metro/$name-0.88.2-worklets.3.tgz" \
       "https://github.com/software-mansion/react-native-reanimated/raw/worklets-1.0-stable/packages/react-native-worklets/bundleMode/metro/$name-0.88.2-worklets.3.tgz"
   done
   ```

   Check the downloads against these SHA-256 checksums, for example with `shasum -a 256 vendor/worklets-metro/*.tgz`. The URL follows the `worklets-1.0-stable` branch, so a mismatch means the files were rebuilt; download them again and use the new names and checksums from this README.

   | File                                 | SHA-256                                                            |
   | ------------------------------------ | ------------------------------------------------------------------ |
   | `metro-0.88.2-worklets.3.tgz`        | `5342216b22c7a938966f4d4bfef09af2163b00c4bdbd1ffb6fbcabaffd99f24c` |
   | `metro-config-0.88.2-worklets.3.tgz` | `4896da18f7365f9d380e28f9bdc447819750295079a7b8be719a5331b777da9d` |

   Commit them. They are about 224 KB in total.

1. Add the overrides for your package manager, listed below.

1. Reinstall the dependencies.

1. Check that each package is installed once, listed below.

1. Restart Metro with `--reset-cache`.

### npm

In `package.json`:

```json
{
  "overrides": {
    "metro": "file:./vendor/worklets-metro/metro-0.88.2-worklets.3.tgz",
    "metro-config": "file:./vendor/worklets-metro/metro-config-0.88.2-worklets.3.tgz"
  }
}
```

Run `npm install`. If `package.json` also lists one of the packages under `dependencies` or `devDependencies`, npm requires the same value there.

### Yarn (Modern and Classic)

In `package.json`:

```json
{
  "resolutions": {
    "metro": "file:./vendor/worklets-metro/metro-0.88.2-worklets.3.tgz",
    "metro-config": "file:./vendor/worklets-metro/metro-config-0.88.2-worklets.3.tgz"
  }
}
```

Run `yarn install`. In a Yarn workspace, put `resolutions` in the root `package.json`.

### pnpm

In `pnpm-workspace.yaml` (pnpm 10 and newer):

```yaml
overrides:
  metro: file:./vendor/worklets-metro/metro-0.88.2-worklets.3.tgz
  metro-config: file:./vendor/worklets-metro/metro-config-0.88.2-worklets.3.tgz
```

With pnpm 9, put the same map in `package.json` under `pnpm.overrides`. Run `pnpm install`.

### Bun

In `package.json`:

```json
{
  "overrides": {
    "metro": "file:./vendor/worklets-metro/metro-0.88.2-worklets.3.tgz",
    "metro-config": "file:./vendor/worklets-metro/metro-config-0.88.2-worklets.3.tgz"
  }
}
```

Run `bun install`.

### Check the install

Each command must show one version of each package, resolved from the tarball:

| Package manager | Command                                       |
| --------------- | --------------------------------------------- |
| npm             | `npm ls metro metro-config`                   |
| Yarn Modern     | `yarn why metro`, `yarn why metro-config`     |
| Yarn Classic    | `yarn why metro`, `yarn why metro-config`     |
| pnpm            | `pnpm why metro metro-config`                 |
| Bun             | `bun why metro metro-config`                  |

## Steps for coding agents

1. Check that the project resolves `metro-runtime` 0.88.2 or newer (for Fast Refresh on Worklet Runtimes). If it resolves an older 0.88 version, update it in the lockfile.
1. Only if the user wants development bytecode: check that the project uses Metro 0.88.2 (React Native 0.89), and stop and report if it does not.
1. Find the package manager from the lockfile: `package-lock.json` (npm), `yarn.lock` with `.yarnrc.yml` (Yarn Modern), `yarn.lock` without it (Yarn Classic), `pnpm-lock.yaml` (pnpm), `bun.lock` or `bun.lockb` (Bun).
1. Download the tarballs and add the overrides as described above. Keep any existing override entries for other packages.
1. Reinstall with the project's package manager, then run the check above. Report each package that has more than one copy.
1. Tell the user to restart Metro with `--reset-cache` and to set `serializer.unstable_hermesCompilerPath`.

## Rebuild the tarballs

1. Change the diffs in `changes/`. They apply to the published package root (`src/...`).
1. Increase `VENDOR_REVISION` in `pack.mts`, so that the file names and package manager caches change.
1. Run `yarn workspace react-native-worklets vendor-metro`. The output is reproducible: the same inputs give byte-identical tarballs.
1. Update the file names in the root `package.json` `resolutions`, and the file names and checksums in this README, then run `yarn install`.
1. CI (`Worklets static checks`) rebuilds the tarballs and fails if they differ from the committed ones or from the checksums in this README.
