# Agent guide for the react-native-reanimated monorepo

Facts that are true on `main` and that agents otherwise re-discover in every session. Verify against the code when in doubt. Fix this file in the same PR that makes it stale.

## Tooling

- Yarn 4 workspaces, single root lockfile, exact versions only (`scripts/disallow-non-exact.js`). Use `yarn`, `yarn dlx`, `yarn workspace <name> <script>`. Never `npm`, `npx` or `pnpm`.
- Node from `.nvmrc`, Ruby from `.ruby-version`, CocoaPods through bundler: `bundle exec pod install`. CI rejects a `Podfile.lock` written by a different CocoaPods version.
- Husky refuses commits and pushes on `main`. Work on a branch.
- Formatters: oxfmt (JS/TS), remark (`yarn format:md`, CI fails on any diff), clang-format (C++/ObjC), cmake-format, spotless (Kotlin/Java). Prettier is not used.
- Oxlint lints JS/TS with type-aware rules, so tsconfigs must not use `baseUrl`. Nested `.oxlintrc.json` files must `extends` the root one.
- Use the existing scripts (root `scripts/`, per-package `scripts/`, `scripts` in each `package.json`). Do not invent ad-hoc build or test scripts.

## Layout

- `packages/react-native-reanimated` - animations library. Depends on worklets.
- `packages/react-native-worklets` - worklet runtimes, serialization, run loops. Nested workspaces: `plugin/` (Babel plugin, workspace `babel-plugin-worklets`) and `plugin-oxc/` (Rust/napi port, workspace `worklets-oxc-plugin`).
- `packages/eslint-plugin-reanimated` - internal lint rules used by both packages.
- `apps/common-app` - all example screens (`src/apps/{reanimated,worklets,css,macos,runtime-tests}`) and the on-device test suites (`runtime-tests/`, a sibling of `src/`). Not runnable on its own.
- `apps/fabric-example` - primary iOS/Android app and the runtime-tests host. No local `node_modules`, everything hoists to the root.
- `apps/macos-example`, `apps/tvos-example` - own `node_modules` (`hoistingLimits: workspaces`).
- `apps/web-example` (Expo web, Playwright), `apps/next-example` (Next.js, Cypress).
- `docs/docs-reanimated`, `docs/docs-worklets` - Docusaurus. Worklets docs are nested into the Reanimated build on publish.

Both packages share one internal layout:

- `src/` TS public API. Platform variants: `x.native.ts`, `x.ts` (web), `xCommon.ts`.
- `Common/cpp/<pkg>/` portable C++ used by iOS and Android.
- `apple/<pkg>/apple/` Objective-C++.
- `android/src/main/cpp/<pkg>/android/` fbjni glue, `android/src/main/java/com/swmansion/<pkg>/` Kotlin.
- `__tests__/` Jest, `__typetests__/` tstyche. `src/mock.ts` must mirror the exports of `src/index.ts` (`yarn validate-mock`).

Committed build artifacts, rebuild them and never hand-edit: `packages/react-native-worklets/plugin/index.js`, `plugin/index.d.ts`, `packages/eslint-plugin-reanimated/index.js`, `packages/eslint-plugin-reanimated/types/`. The pre-commit hook rebuilds and stages the worklets plugin.

## How the pieces link

- `node_modules/react-native-reanimated` and `node_modules/react-native-worklets` are symlinks to `packages/*`. Reanimated always compiles against in-repo worklets headers.
- Package entry points: `react-native` and `source` point at `src/index` (apps, Metro, Jest). `main`, `module` and `types` point at `lib/` (npm consumers, `type:check`, madge, tree-shake checks). A stale `lib/` breaks checks but never the app.
- Reanimated's Worklets package compatibility is declared in `peerDependencies` and `compatibility.json` (checked by `yarn validate-peers` and by Android `preBuild`). Private build definitions in `RNReanimated.podspec` and `android/CMakeLists.txt` set `WORKLETS_STABLE_API_TARGET` for per-function C++ checks.
- Reanimated native code may include exactly one worklets header, `<worklets/Compat/StableApi.h>`. `packages/react-native-reanimated/scripts/validate-worklets-includes.sh` enforces this.
- Never let a `jsi::JSError` of a Worklet Runtime reach React Native's error handling. React Native reads `error.value()` as a value of the RN Runtime and crashes. In Worklets, report errors without a JS caller with `MainLogger` and rethrow for a caller on another runtime with `invokeWithErrorRedirect`; Reanimated, limited to `StableApi.h`, throws `std::runtime_error` where no JS caller exists. Skill: `worklet-runtime-js-errors`.
- React Native 0.89 umbrella headers (`<React/View.h>` and others) need an `#if __has_include` check, because React Native 0.87 and 0.88 do not have them. Include them through `Common/cpp/<pkg>/Compat/ReactNative*.h`, not directly. `scripts/validate-compat-includes.sh` enforces this.
- `packages/react-native-reanimated/plugin` re-exports `react-native-worklets/plugin`.
- The Worklet Syntax plugins autoworkletize only Worklets' own functions. Reanimated's names live in `packages/react-native-reanimated/autoworkletization`, Gesture Handler's in a Yarn patch. The `babel.config.js` files of the example apps and of `packages/react-native-reanimated` pass both to the `autoworkletization` option.
- Static feature flags: `src/featureFlags/staticFlags.json` merged with the app's `package.json` field `reanimated.staticFeatureFlags` or `worklets.staticFeatureFlags`. iOS injects them through `scripts/*_utils.rb` into the podspec `OTHER_CFLAGS`, Android through `build.gradle.kts` into CMake arguments. The flags become compiler defines, so re-run `pod install` after changing them.
- The `@/` alias to `apps/common-app/src` is declared in `apps/common-app/tsconfig.native.json` and in `module-resolver` in `apps/fabric-example/babel.config.js`, `apps/macos-example/babel.config.js` and `apps/web-example/babel.config.js`. Keep them in sync.

## Where to look: worklets

- JS to C++ surface: not the TurboModule spec. `src/specs/NativeWorkletsModule.ts` has three methods. Everything else is `globalThis.__workletsModuleProxy`, installed in `JSIWorkletsModuleProxy::toOptimizedObject` and mirrored in `src/WorkletsModule/workletsModuleProxy.ts`, `NativeWorklets.native.ts` and `src/privateGlobals.d.ts`. Adding a native method needs no codegen change.
- Platform seam: `RuntimeBindings` (`Common/cpp/worklets/WorkletRuntime/RuntimeBindings.h`), a struct of `std::function`s built by each platform module. A complete example of core plus both backends is `requestAnimationFrame`: `Common/cpp/worklets/AnimationFrameQueue/`, `apple/worklets/apple/AnimationFrameQueue.mm`, Kotlin `runloop/AnimationFrameQueue.kt`.
- Runtimes: `RuntimeKind` 1 = React Native, 2 = UI, 3 = Worker (`src/runtimeKind.ts`). The UI runtime runs on the platform main thread (`AsyncQueueUI` over `UIScheduler`). Each worker runtime owns a thread (`Common/cpp/worklets/RunLoop/AsyncQueueImpl.cpp`). `runOnUISync` and `runOnRuntimeSync` run inline on the caller.
- Scheduling order: `scheduleOnUI` batches inside `queueMicrotask` (`src/threads.native.ts`). `runOnUISync`, `Synchronizable.getBlocking`/`setBlocking`, native `getViewProp` and worker-runtime writes bypass that batch. Most ordering bugs come from this.
- Serialization: `Common/cpp/worklets/SharedItems/` and `src/memory/`. `Serializable::undefined()` is a shared singleton.
- Runtime setup: `Common/cpp/worklets/NativeModules/WorkletsModuleProxy.cpp` creates the runtimes, decorators in `Common/cpp/worklets/WorkletRuntime/` install the globals.
- Bundle Mode: Metro helper `react-native-worklets/bundleMode`. Fast Refresh on Worklet Runtimes needs `HMRClient.addModuleUpdateListener`, which Metro 0.88.0 and 0.88.1 do not have. The patches in `packages/react-native-worklets/bundleMode/patches/` are only for Worklets 0.14 and older. Both plugins read Metro's `supportsInlineModules` Babel caller flag (Metro 0.88 with the React Native 0.89 `@react-native/metro-babel-transformer`; the root `package.json` resolves that transformer to 0.89 for every app, also `tvos-example` and `macos-example` on older React Native). With the flag, each worklet module is a `require("metro:inline;base64,<module>")` dependency of the file that defines it and Metro resolves it to a virtual module beside the importer (needs `resolver.unstable_allowVirtualModules`, set by `bundleModeMetroConfig`); nothing is written to disk. Without the flag, the plugins emit worklet factories in place. Jest materializes inline modules into `.jest-inline-modules/` (`jest/inlineModuleResolver.js`).

## Where to look: reanimated

- JS to C++ surface: same pattern as worklets. `src/specs/NativeReanimatedModule.ts` has one method, `installTurboModule`. The real API is `globalThis.__reanimatedModuleProxy`, installed in `ReanimatedModuleProxy::toOptimizedObject` (`Common/cpp/reanimated/NativeModules/`) and typed in `src/ReanimatedModule/reanimatedModuleProxy.ts`. `src/ReanimatedModule/NativeReanimated.ts` wraps it on native, `js-reanimated/JSReanimated.ts` is the web implementation.
- Platform seam: `Common/cpp/reanimated/Tools/PlatformDepMethodsHolder.h`, filled by `apple/reanimated/apple/ReanimatedModule.mm` and `android/src/main/cpp/reanimated/android/NativeProxy.cpp`. Frame ticks and event dispatch come from `REANodesManager.mm` (CADisplayLink) and `NodesManager.kt` (ReactChoreographer).
- UI runtime globals used by JS worklets (`_updateProps`, `_measure`, `_dispatchCommand`, `_obtainProp`, `_notifyAboutProgress`, `_setGestureState` and others) are installed in `Common/cpp/reanimated/RuntimeDecorators/UIRuntimeDecorator.cpp`. The React Native runtime side is `RNRuntimeDecorator.cpp`.
- Style update path: `useAnimatedStyle` and `useAnimatedProps` (`src/hook/`) write through `src/updateProps/updateProps.native.ts`, which calls `_updateProps` on the UI runtime. Native stores the values in `Fabric/updates/AnimatedPropsRegistry` and `UpdatesRegistryManager`, and `Fabric/ReanimatedCommitHook` applies them to the shadow tree with `cloneShadowTreeWithNewProps` (`Fabric/ShadowTreeCloner`) on every commit. `Fabric/ReanimatedMountHook` runs after mount.
- Animated components: `src/createAnimatedComponent/` (`AnimatedComponent.native.tsx`, `JSPropsUpdater`, `InlinePropManager`, `NativeEventsManager`, `PropsFilter`). Shared values live in `src/mutables.native.ts` and `src/mutablesCommon.ts`.
- Events: `src/WorkletEventHandler.native.ts` registers through `registerEventHandler`, native side in `Common/cpp/reanimated/Events/UIEventHandlerRegistry`.
- Layout animations: JS in `src/layoutReanimation/` and `src/UpdateLayoutAnimations.native.ts` (`configureLayoutAnimationBatch`). Native in `Common/cpp/reanimated/LayoutAnimations/`: `LayoutAnimationsManager` holds configs, `LayoutAnimationsProxyRegistry` creates a `LayoutAnimationsProxy` as the `MountingOverrideDelegate` for each surface. Shared element transitions are in `SharedTransitions.cpp` and the `REASharedTransitionBoundary` Fabric component in `Common/NativeView/`.
- CSS animations and transitions: JS in `src/css/` (`platform.native.ts` picks `css/native`, `platform.ts` picks `css/web`). Native in `Common/cpp/reanimated/CSS/` with `registries/` (keyframes, animations, transitions), `core/`, `interpolation/`, `easing/`, driven by `Fabric/updates/OperationsLoop`. Platform pieces in `apple/reanimated/apple/CSS` and `android/src/main/cpp/reanimated/android/CSS`.
- Other native features: `AnimatedSensor/`, `PseudoStyles/`, keyboard in `apple/reanimated/apple/keyboardObserver` and `android/src/main/java/com/swmansion/reanimated/keyboard`.

## Commands

```sh
yarn                                   # install (needed in every new worktree)
yarn build-packages                    # builds worklets then reanimated (bob), rebuilds the Babel plugin and the Oxc plugin, fills lib/
yarn workspace react-native-worklets build
yarn workspace <pkg> type:check        # native + web + common-app + type tests
yarn workspace <pkg> lint              # lint:js + lint:android + lint:apple + lint:clang-tidy (+ lint:plugin)
yarn workspace <pkg> test              # Jest (root binary); `yarn workspace <pkg> jest <pattern>` for one file
yarn workspace <pkg> format
yarn lint && yarn format && yarn format:md   # repo-wide
yarn test:scripts                      # tests for root scripts/
yarn build-apps                        # regenerates apps/*/ios/Podfile.lock; macos-example may fail, that is known
```

iOS (`apps/fabric-example/ios`): workspace `FabricExample.xcworkspace`, schemes `Debug FabricExample`, `Release FabricExample` and `RuntimeTests` (the Debug build, run with `RUNTIME_TESTS_LIBRARY=reanimated`), configurations `Debug`, `Release` and `ReleaseRuntimeTests` (Release with the runtime-test bundles embedded). `Debug` starts the runtime tests instead of the example app when launched with `RUNTIME_TESTS_LIBRARY` set. Pod-only schemes `RNWorklets` and `RNReanimated` compile native code without the app. `RCT_USE_PREBUILT_RNCORE=0 RCT_USE_RN_DEP=0` builds React Native from source (needed for sanitizers). Re-run `pod install` after switching branches when native files were added or removed, because the podspecs glob sources.

Android: `yarn workspace fabric-example android` (`--active-arch-only`). The `debug` build starts the runtime tests instead of the example app when launched with the `RUNTIME_TESTS_LIBRARY` intent extra. The library is fixed for the life of the process, so such a launch needs a cold start (`am start -S`). Worklets/Reanimated cannot be built without an app project and the React Native Gradle Plugin. Gradle does not track worklets package files for `createBundleReleaseJsAndAssets`, so pass `--rerun` after editing JS.

Fast C++ syntax check without a native build. Run from `packages/react-native-worklets` after `pod install` in fabric-example:

```sh
RN=../../node_modules/react-native
HERMES=../../apps/fabric-example/ios/Pods/hermes-engine/destroot/include
clang++ -std=c++20 -fsyntax-only -DWORKLETS_STABLE_API_TARGET='"0.14.0"' \
  -I Common/cpp -I $RN/ReactCommon/jsi -I $RN/ReactCommon \
  -I $RN/ReactCommon/callinvoker -I $RN/ReactCommon/react/nativemodule/core -I $HERMES <file.cpp>
```

`compile_commands.json` (for clangd and `lint:clang-tidy`) exists only after a real build. clangd errors in a fresh checkout are include-path noise.

## Tests

- Jest: per-package configs. Reanimated has the projects `native`, `ios`, `android` and `web`. `packages/react-native-reanimated/jest/resolver.js` forces web variants for the modules listed in `WEB_ONLY_IN_JEST` (`useAnimatedStyle`, `mutables` and others), so a green `native` project does not prove that a `.native.ts` file ran.
- Type tests: `__typetests__/*.tst.ts` through `scripts/test-ts.sh` (tstyche).
- Runtime tests (ReJest, on device): suites in `apps/common-app/runtime-tests/{reanimated,worklets,self-tests}`, harness in `apps/common-app/runtime-tests/ReJest`, entry points `apps/fabric-example/index.runtimeTests.*.js`. Driver:

```sh
yarn workspace fabric-example runtime-tests --library worklets --platform ios --udid <udid>
```

- `--library` takes `reanimated`, `worklets` or `self-tests`. `--platform` takes `ios` or `android`, with the device given by `--udid`, `--serial` or `--avd`. `--configuration` takes `Debug` (the default, the same build as a normal Debug build) or `ReleaseRuntimeTests`. Other flags: `--only suiteA,suiteB`, `--skip-build`, `--metro-port N`, `--port N`, `--full`. `--headless-task` (Android, `worklets` only) runs the suites of `apps/common-app/runtime-tests/worklets/headlessSuites.ts` in a headless JS task of a process that has no Activity. Without `--full` a run uses the short variants that PR CI runs: fewer GC-loop iterations, and a subset of the execution-order matrix. The nightlies pass `--full`.
- The reporting port defaults to the Metro port plus one (8082 for Release, which embeds the bundle and runs no Metro). The driver hands the resulting `ws://127.0.0.1:<port>` to the app at launch as `RUNTIME_TESTS_WS_URL` (iOS process env, Android intent extra), so `--port` works for Release builds too. `--skip-build` installs whatever is already built for that configuration. iOS builds go to `apps/fabric-example/ios/build/DerivedData`, where a manual `xcodebuild -derivedDataPath` build in the same place is reused. A build for a simulator compiles only its architecture, and `--build-only` without `--udid` builds every simulator architecture. `--help` lists everything. Approximate durations: self-tests under a minute, worklets about 1 minute, reanimated about 2 minutes.
- ReJest semantics: `mockAnimationTimer()` advances 16 ms per real frame, `mockAnimationTimer(false)` holds a nonzero time until `advanceAnimationTimer(ms)` adds it and waits 3 frames (a spring takes at most 64 ms per frame), `wait()` is real time, `waitForNotification` is the idiom for "animation finished", `toThrow` matches substrings, `toMatchNativeSnapshots` compares against pixel-grid-rounded native metrics with a 0.5 dp tolerance. Suites are `__DEV__`-gated inconsistently, so a `__DEV__`-only assertion can fail only in the Release nightly. Android emulators need GPU acceleration (`hw.gpu.mode=host`) or mocked-clock tests time out.
- CI: `*-static-checks.yml`, `runtime-tests-{ios,android,nightly,sanitizers-nightly}.yml`, `{android,apple}-validation.yml`, `changelog-check.yml`, `yarn-validation.yml`, example build checks, docs build and publish, `npm-*-publish*.yml`.
- For native GitHub stacks, `ci.yml` runs each path-filtered check on the highest open, non-draft PR if any unmerged layer through that PR selects it. A lower PR runs checks through its own revision if a higher layer is out of sync. Add the `full-ci-override` label to a ready intermediate PR to queue those checks through that layer and run them on subsequent pushes. The separate override workflow waits for active CI and requests a rerun for the same PR and head SHA. Before a stack is linked, PRs targeting a branch other than `main` or `*-stable` run all dispatcher checks to cover changes in earlier layers. Reruns read current labels. Deferred PRs skip `Required checks`. If the tip closes or becomes a draft, verify a fresh run on the intended merge revision before merging. Workflows outside the dispatcher, including package static checks and changelog validation, keep their own triggers.
- Sanitizer nightly: a report whose `SUMMARY` line matches an entry of `apps/fabric-example/sanitizer-known-issues.json` (and whose full text matches the entry's optional `text` pattern) is a warning, every other report fails the job (`apps/fabric-example/scripts/sanitizer-reports.mts`). List only findings that are fixed upstream but not yet released, with the upstream link; check the installed React Native source before adding one.

## Cross-cutting change checklist

- New native binding: `Common/cpp`, then `android/src/main/cpp`, Kotlin (if exposed), `apple/`, then `src/` TS (`workletsModuleProxy.ts`, `privateGlobals.d.ts`, `mock.ts`).
- Worklets public API change: grep `packages/react-native-reanimated/src`, the largest consumer.
- Babel plugin change: run `plugin/__tests__`, rebuild `plugin/index.js`, rebuild both packages.
- Any package change needs a new changelog fragment `packages/<pkg>/changelog/<slug>.<breaking|feature|fix|other>.md` that holds one sentence. Write the file directly, or run `yarn workspace <react-native-reanimated|react-native-worklets> changelog:add --type <type> --message '<One sentence>'`. Use single quotes, because the shell runs backticks inside double quotes. Do not write the PR link or the author (the optional lines `pr: <number>` and `by: @user1, @user2` exist for the cases that the release script cannot resolve), and do not edit `CHANGELOG.md`: `yarn changelog:squash` fills it at release. On Reanimated stable branches older than `4.7-stable`, `changelog-check` uses the old layout and is always red. Ignore it there. Worklets stable branches up to and including `worklets-0.13-stable` also use the old layout. There, add a bullet under `## Unpublished` in `packages/react-native-worklets/CHANGELOG.md` with the PR and author links instead of a fragment, and leave out changes to other packages, because `changelog-check` requires a `CHANGELOG.md` entry for each changed package. On newer stable branches, a red check means that the cherry-pick lost its fragment.
- Docs-visible API change: update `docs/docs-reanimated` and/or `docs/docs-worklets`.
- Do not commit changes to the playground files `apps/common-app/src/apps/reanimated/examples/EmptyExample.tsx` and `apps/common-app/src/apps/css/examples/animations/screens/testExamples/Playground.tsx`.
- PR template: `.github/PULL_REQUEST_TEMPLATE.md` (Summary, Test plan).

## Fresh checkout or worktree

1. `yarn` - a new worktree has no `node_modules`.
1. `yarn build-packages` - fills `lib/` and rebuilds both plugins. `type:check` and `circular-dependency-check` fail without it.
1. After merging across a version bump: `yarn jest --clearCache`.
1. `cd apps/fabric-example/ios && bundle exec pod install` when native files changed.

## Release facts

- The release procedure lives in `packages/react-native-reanimated/RELEASE.md`. Agent skills for releases and cherry-picks live in `.agents/skills/` (`.claude/skills` links to it): `reanimated-release`, `worklets-release`, `reanimated-cherry-pick` and `worklets-cherry-pick`. Worklets follows the same flow from `worklets-<X.Y>-stable` branches, and its version file is `src/debug/jsVersion.ts`.
- Mark each stable Worklets C++ free-function declaration with `WORKLETS_STABLE_API_SINCE("major.minor.patch")` in `StableApi.h`. Use the first release that supports that function's current contract. Update only the affected function's version when it changes incompatibly. Every native target that includes the stable header must set `WORKLETS_STABLE_API_TARGET`. Worklets and Reanimated set it in their podspecs and Android CMake files. Keep shared class definitions independent of that setting so they can be used across translation units.
