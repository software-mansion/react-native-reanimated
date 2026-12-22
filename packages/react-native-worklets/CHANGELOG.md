# Changelog

## 0.14.3 — 2026-12-22

### 🐛 Bug fixes

- Explicitly require callable worklets during serialization and reject non-callable runtime initializers. ([#12020](https://github.com/software-mansion/react-native-reanimated/pull/12020) by [@tjzel](https://github.com/tjzel))

### 💡 Others

- Add Bundle Mode `metro-runtime` patches for Metro 0.87.4 and 0.88.2. ([#11967](https://github.com/software-mansion/react-native-reanimated/pull/11967) by [@tjzel](https://github.com/tjzel))

## 0.14.2 — 2026-12-15

### 🐛 Bug fixes

- Avoid rebasing `require()` calls in Bundle Mode when `require` is lexically shadowed instead of referencing the module loader. ([#11894](https://github.com/software-mansion/react-native-reanimated/pull/11894) by [@tjzel](https://github.com/tjzel))
- Include reconstructed worklet class declarations in the Legacy Eval parameter-default prelude so defaults like `x = new C()` can instantiate worklet classes. ([#11893](https://github.com/software-mansion/react-native-reanimated/pull/11893) by [@tjzel](https://github.com/tjzel))
- Guard the `name` property lookup in `JSLogger::handleJSError` so a throwing `name` getter falls back to `WorkletsError` instead of escaping the Debug error handler. ([#11892](https://github.com/software-mansion/react-native-reanimated/pull/11892) by [@tjzel](https://github.com/tjzel))
- Check in development builds that worklet unpackers were transformed before reading `__initData` in `NativeWorklets`, so a missing Worklets plugin reports itself even when modules load eagerly. ([#11881](https://github.com/software-mansion/react-native-reanimated/pull/11881) by [@tjzel](https://github.com/tjzel))
- Hide the console window that `hermesc` opens on Windows for each worklet compiled to Hermes bytecode. ([#11711](https://github.com/software-mansion/react-native-reanimated/pull/11711) by [@Alauddinkhan29](https://github.com/Alauddinkhan29))
- Keep the iOS display link active for four idle frames before pausing it. ([#11708](https://github.com/software-mansion/react-native-reanimated/pull/11708) by [@tjzel](https://github.com/tjzel))
- Run the worklet transform self-test before installing the unpackers, so a missing Babel plugin reports itself instead of throwing on an undefined value. ([#11705](https://github.com/software-mansion/react-native-reanimated/pull/11705) by [@Alauddinkhan29](https://github.com/Alauddinkhan29))
- In Debug builds, a job of a batch scheduled on the UI Runtime that fails to deserialize no longer drops the remaining jobs of the batch, and native errors of scheduled jobs name the runtime they come from. ([#11696](https://github.com/software-mansion/react-native-reanimated/pull/11696) by [@tjzel](https://github.com/tjzel))
- Errors thrown on a Worklet Runtime while it loads its bundle, applies a Fast Refresh update, loads a custom serializable or initializes a synchronous Shareable now reach the caller as regular errors instead of crashing the app. ([#11694](https://github.com/software-mansion/react-native-reanimated/pull/11694) by [@tjzel](https://github.com/tjzel))
- Fix the source maps of files that contain worklets when they are compiled by the Oxc plugin. ([#11688](https://github.com/software-mansion/react-native-reanimated/pull/11688) by [@tshmieldev](https://github.com/tshmieldev))
- Keep React Native's stack frame collapsing in LogBox when Bundle Mode renames worklet frames, and deprecate `bundleModeMetroConfig` in favor of `getBundleModeMetroConfig`. ([#11687](https://github.com/software-mansion/react-native-reanimated/pull/11687) by [@tshmieldev](https://github.com/tshmieldev))
- Report JS errors thrown while a worklet scheduled on a Worklet Runtime is deserialized in Debug builds instead of crashing the app. ([#11684](https://github.com/software-mansion/react-native-reanimated/pull/11684) by [@tjzel](https://github.com/tjzel))
- Errors thrown on the RN Runtime and rethrown by `runOnRNSync` on a Worklet Runtime are now `Error` instances. ([#11652](https://github.com/software-mansion/react-native-reanimated/pull/11652) by [@tjzel](https://github.com/tjzel))
- Fix worklets in Legacy Eval Mode not seeing captured values in parameter defaults. ([#11647](https://github.com/software-mansion/react-native-reanimated/pull/11647) by [@tjzel](https://github.com/tjzel))
- Fix the worklet plugins failing on an object method worklet that uses an outer binding of the same name. ([#11640](https://github.com/software-mansion/react-native-reanimated/pull/11640) by [@tjzel](https://github.com/tjzel))
- Report "\[Worklets] Runtime id must be a number." in Debug builds when a Worklets API receives a runtime id that is not a number. ([#11512](https://github.com/software-mansion/react-native-reanimated/pull/11512) by [@tjzel](https://github.com/tjzel))
- Fix a crash when `runOnRuntimeSync`, `runOnRuntimeSyncWithId` or `runOnUISync` threw an error object that belonged to the target runtime instead of the calling runtime. ([#11481](https://github.com/software-mansion/react-native-reanimated/pull/11481) by [@tjzel](https://github.com/tjzel))

### 💡 Others

- Prevent stale iOS display-link test probe ticks from overwriting a reused publication outcome Synchronizable after restart. ([#11896](https://github.com/software-mansion/react-native-reanimated/pull/11896) by [@tjzel](https://github.com/tjzel))
- Add example-only instrumentation for observing iOS display link ticks in runtime tests. ([#11720](https://github.com/software-mansion/react-native-reanimated/pull/11720) by [@tjzel](https://github.com/tjzel))

## 0.14.1 — 2026-11-30

### 🐛 Bug fixes

- Replace Bundle Mode worklet files in one step, so a Metro transform running in parallel never reads an empty or partial file. ([#11612](https://github.com/software-mansion/react-native-reanimated/pull/11612) by [@tjzel](https://github.com/tjzel))
- Report a worklet whose module cannot be loaded on a Worklet Runtime as a JavaScript error instead of aborting the app in development builds. ([#11594](https://github.com/software-mansion/react-native-reanimated/pull/11594) by [@tjzel](https://github.com/tjzel))
- Fix a UI thread deadlock when a UI-thread caller scheduled a UI job while jobs from other threads were queued. ([#11552](https://github.com/software-mansion/react-native-reanimated/pull/11552) by [@sergeich](https://github.com/sergeich))
- Keep running the other `requestAnimationFrame` callbacks of a frame and their microtasks when one of them throws, report each error, and stop leaking timer callbacks that throw, on the UI Runtime and on Worker Runtimes. ([#11546](https://github.com/software-mansion/react-native-reanimated/pull/11546) by [@tjzel](https://github.com/tjzel))
- Fix Bundle Mode stack traces so that errors in a worklet point to the file and line where it was written. ([#11456](https://github.com/software-mansion/react-native-reanimated/pull/11456) by [@tshmieldev](https://github.com/tshmieldev))
- Fix the Legacy Eval worklet source maps so that errors in a worklet point to the line where it was written. ([#11455](https://github.com/software-mansion/react-native-reanimated/pull/11455) by [@tshmieldev](https://github.com/tshmieldev))
- Preserve UI job order when scheduling work from the UI thread. ([#11439](https://github.com/software-mansion/react-native-reanimated/pull/11439) by [@tjzel](https://github.com/tjzel))

### 💡 Others

- Restricted UI queue draining to platform scheduler implementations. ([#11589](https://github.com/software-mansion/react-native-reanimated/pull/11589) by [@tjzel](https://github.com/tjzel))
- Run timer callbacks on Worker Runtimes through the same scheduling path as scheduled worklets. ([#11542](https://github.com/software-mansion/react-native-reanimated/pull/11542) by [@tjzel](https://github.com/tjzel))

## 0.14.0 — 2026-11-19

### 🎉 New features

- Warn when an `importForwarding.relativePaths` entry has only common folder names such as `src`, and add the `silenceDangerousPathsWarning` plugin option to turn the warning off. ([#11415](https://github.com/software-mansion/react-native-reanimated/pull/11415) by [@tjzel](https://github.com/tjzel))
- Add `WebSocket` on Worklet Runtimes. ([#11157](https://github.com/software-mansion/react-native-reanimated/pull/11157) by [@tjzel](https://github.com/tjzel))
- Add `abortWorkletRuntime` and the `abortable` runtime option to stop a Worker Runtime, dropping its pending work and rejecting the matching promises. ([#11063](https://github.com/software-mansion/react-native-reanimated/pull/11063) by [@tshmieldev](https://github.com/tshmieldev))
- Add cross-runtime stack traces in development builds, when `ENABLE_CROSS_RUNTIME_STACK_TRACES` is enabled, to errors thrown by functions run with `scheduleOnRN` and `runOnRNSync`. ([#10798](https://github.com/software-mansion/react-native-reanimated/pull/10798) by [@tshmieldev](https://github.com/tshmieldev))
- Add typed `createSerializable` variants, for example `createSerializableArray` and `createSerializableMap`, that accept only one type of value. ([#10770](https://github.com/software-mansion/react-native-reanimated/pull/10770) by [@tshmieldev](https://github.com/tshmieldev))
- Add `runOnRNSync` to run a function synchronously on the RN Runtime, including from UI and Worker Runtimes when Bundle Mode is enabled. ([#10767](https://github.com/software-mansion/react-native-reanimated/pull/10767) by [@tshmieldev](https://github.com/tshmieldev))
- Add `setSerializableMapping`, `getSerializableMapping`, `hasSerializableMapping` and `removeSerializableMapping` to control the value that other runtimes receive in place of an object, and deprecate `serializableMappingCache`. ([#10758](https://github.com/software-mansion/react-native-reanimated/pull/10758) by [@tshmieldev](https://github.com/tshmieldev))
- Support `import()` of lazy Metro chunks on Worklet Runtimes in Bundle Mode. ([#10711](https://github.com/software-mansion/react-native-reanimated/pull/10711) by [@tjzel](https://github.com/tjzel))
- Add the Bundle Mode patches for `metro` and `metro-runtime` 0.87.0. ([#10455](https://github.com/software-mansion/react-native-reanimated/pull/10455) by [@jslok](https://github.com/jslok))
- Read the iOS dev bundle in Bundle Mode from the file that React Native 0.88 and newer persists, instead of downloading it again. ([#10181](https://github.com/software-mansion/react-native-reanimated/pull/10181) by [@tjzel](https://github.com/tjzel))

### 🐛 Bug fixes

- Run the remaining frame finalizers in the next frame when one of them throws. ([#11431](https://github.com/software-mansion/react-native-reanimated/pull/11431) by [@tjzel](https://github.com/tjzel))
- Report an error thrown by a microtask at the checkpoint of a scheduled worklet the same way as an error thrown by the worklet, instead of crashing the app in debug builds. ([#11421](https://github.com/software-mansion/react-native-reanimated/pull/11421) by [@tjzel](https://github.com/tjzel))
- Run the microtasks queued by a synchronous call into a Worklet Runtime (`runOnUISync`, `runOnRuntimeSync`, and the calls Reanimated makes for events) when the outermost call into that runtime returns, instead of leaving them for a later task. ([#11410](https://github.com/software-mansion/react-native-reanimated/pull/11410) by [@tjzel](https://github.com/tjzel))
- Make `importForwarding.moduleNames` match only exact module names, so `my-library` no longer forwards imports from `my-library/utils` unless that subpath is also in the list. ([#11402](https://github.com/software-mansion/react-native-reanimated/pull/11402) by [@tjzel](https://github.com/tjzel))
- Fix the UI runtime frame loop running on every vsync on Android when React starts without an Activity and no headless JS task is active. ([#11400](https://github.com/software-mansion/react-native-reanimated/pull/11400) by [@tjzel](https://github.com/tjzel))
- Fix the iOS, tvOS and macOS builds failing on Xcode 27 because of the deployment target of the privacy manifest bundle. ([#11374](https://github.com/software-mansion/react-native-reanimated/pull/11374) by [@tjzel](https://github.com/tjzel))
- Request UI Runtime animation frames only when callbacks or finalizers are pending instead of on every frame. ([#11372](https://github.com/software-mansion/react-native-reanimated/pull/11372) by [@tjzel](https://github.com/tjzel))
- Autoworkletize the inline `withCallback`, `custom` and `progressAnimation` functions of `SharedTransition` builder chains, and layout animation callbacks after `reduceMotion`, `dampingRatio` or `withTargetValues`, in the Babel and Oxc plugins. ([#11283](https://github.com/software-mansion/react-native-reanimated/pull/11283) by [@pawicao](https://github.com/pawicao))
- Stop the Android dev bundle download in Bundle Mode from blocking forever when the development server stops sending data. ([#11167](https://github.com/software-mansion/react-native-reanimated/pull/11167) by [@tjzel](https://github.com/tjzel))
- Fix `performance.now()` on Worklet Runtimes on iOS to use the same clock as the React Native Runtime. ([#11156](https://github.com/software-mansion/react-native-reanimated/pull/11156) by [@tjzel](https://github.com/tjzel))
- Fix a Shareable treating a new Worker Runtime as its host when the new runtime reuses the memory address of the destroyed host runtime. ([#11140](https://github.com/software-mansion/react-native-reanimated/pull/11140) by [@tjzel](https://github.com/tjzel))
- Autoworkletize worklet callbacks of `runOnRuntimeAsyncWithId`, `createWorkletRuntime`, `createShareable`, `registerCustomSerializable`, the `withTiming` `easing` option and `useHandler` in the Babel and Oxc plugins. ([#11083](https://github.com/software-mansion/react-native-reanimated/pull/11083) by [@tjzel](https://github.com/tjzel))
- Fix crashes and use-after-free errors when a Worklet Runtime is created at the memory address of a destroyed one: Worklets now identify runtimes by their React Native instance and runtime id instead of their address, so values cached for a destroyed runtime, Remote Functions hosted on it and Networking callbacks are never read or released through another runtime. ([#11073](https://github.com/software-mansion/react-native-reanimated/pull/11073) by [@tjzel](https://github.com/tjzel))
- Rebase relative `require()` calls inside worklet bodies in Bundle Mode also in files that are not in `importForwarding.relativePaths`. ([#10935](https://github.com/software-mansion/react-native-reanimated/pull/10935) by [@tjzel](https://github.com/tjzel))
- Fix a worklet that assigns to a captured variable failing with `invalid assignment left-hand side` on Hermes when Bundle Mode is disabled. ([#10889](https://github.com/software-mansion/react-native-reanimated/pull/10889) by [@tshmieldev](https://github.com/tshmieldev))
- Bundle Mode works with Metro `inlineRequires` disabled, and `getBundleModeMetroConfig` no longer forces it. ([#10862](https://github.com/software-mansion/react-native-reanimated/pull/10862) by [@tjzel](https://github.com/tjzel))
- Keep the library prefix in the names the Oxc plugin gives worklets under `node_modules` when the path uses Windows separators. ([#10856](https://github.com/software-mansion/react-native-reanimated/pull/10856) by [@YevheniiKotyrlo](https://github.com/YevheniiKotyrlo))
- Fix a memory leak in which a worklet and a JS function it calls kept each other alive, with everything they captured, when the closure of the function reached the worklet (for example a `runOnJS` callback in a scroll or gesture handler). ([#10854](https://github.com/software-mansion/react-native-reanimated/pull/10854) by [@knappam](https://github.com/knappam))
- Fix the Jest resolver resolving web implementations for every module of packages that peer-depend on Worklets, such as Reanimated, when installed with pnpm. ([#10821](https://github.com/software-mansion/react-native-reanimated/pull/10821) by [@ryanlntn](https://github.com/ryanlntn))
- Fix a crash in release builds when the initializer passed to `createWorkletRuntime` throws. ([#10774](https://github.com/software-mansion/react-native-reanimated/pull/10774) by [@tshmieldev](https://github.com/tshmieldev))
- Fix RegExp, Error and typed array Serializables being serialized again when passed to `createSerializable`. ([#10771](https://github.com/software-mansion/react-native-reanimated/pull/10771) by [@tshmieldev](https://github.com/tshmieldev))
- Stop a Worklets `XMLHttpRequest` that was aborted or reopened after `send` to a non-HTTP URL from later firing a stale `error` and failing the next request. ([#10731](https://github.com/software-mansion/react-native-reanimated/pull/10731) by [@ahmdshrif](https://github.com/ahmdshrif))
- Point the Worklets plugin option docs links to the renamed `worklets-plugin` docs pages. ([#10709](https://github.com/software-mansion/react-native-reanimated/pull/10709) by [@tshmieldev](https://github.com/tshmieldev))
- Fall back to a timer in web `scheduleOnUI` and `runOnUIAsync` when `requestAnimationFrame` is unavailable, such as during server-side rendering in Node.js. ([#10667](https://github.com/software-mansion/react-native-reanimated/pull/10667) by [@robhogan](https://github.com/robhogan))
- Initialize `__DEV__` in JavaScript and remove the native development flag plumbing. ([#10632](https://github.com/software-mansion/react-native-reanimated/pull/10632) by [@tshmieldev](https://github.com/tshmieldev))
- Accept Groovy `GString` values for `ndkVersion` and `ndkPath` from the root Gradle project instead of ignoring them. ([#10544](https://github.com/software-mansion/react-native-reanimated/pull/10544) by [@piaskowyk](https://github.com/piaskowyk))
- Stop the Babel plugin reading every worklet's sources off disk to fill `sourcesContent`, a field it deletes again before returning the map, so a source that is not on disk no longer aborts the whole transform. ([#10510](https://github.com/software-mansion/react-native-reanimated/pull/10510) by [@YevheniiKotyrlo](https://github.com/YevheniiKotyrlo))

### 💡 Others

- Remove the `__flushAnimationFrame` compatibility entry that Reanimated 4.3 used. ([#11419](https://github.com/software-mansion/react-native-reanimated/pull/11419) by [@tjzel](https://github.com/tjzel))
- Document that `importForwarding.relativePaths` also matches folders inside packages in `node_modules`. ([#11403](https://github.com/software-mansion/react-native-reanimated/pull/11403) by [@tjzel](https://github.com/tjzel))
- Added support for React Native 0.89 and dropped support for React Native 0.86. ([#11298](https://github.com/software-mansion/react-native-reanimated/pull/11298) by [@pawicao](https://github.com/pawicao))
- Add a privacy manifest that declares the system boot time API for the clock of `performance.now()` on Apple. ([#11206](https://github.com/software-mansion/react-native-reanimated/pull/11206) by [@tjzel](https://github.com/tjzel))
- Check in Debug builds that the runtime ids which JS passes to native Worklets methods are valid integers. ([#11170](https://github.com/software-mansion/react-native-reanimated/pull/11170) by [@tjzel](https://github.com/tjzel))
- Replaced the test-only `getAliveRuntimeCount()` binding with `isRuntimeAlive(runtimeId)`, which checks if one Worklet Runtime is destroyed. ([#11163](https://github.com/software-mansion/react-native-reanimated/pull/11163) by [@tjzel](https://github.com/tjzel))
- Fix the `bundleMode` documentation link in the Babel plugin option types. ([#11155](https://github.com/software-mansion/react-native-reanimated/pull/11155) by [@tjzel](https://github.com/tjzel))
- Fold the duplicated Debug and Release versions of the native `runOnUISync` and `runOnRuntimeSync` helpers. ([#11119](https://github.com/software-mansion/react-native-reanimated/pull/11119) by [@tshmieldev](https://github.com/tshmieldev))
- Mark `AsyncQueueImpl` as `final`. ([#11118](https://github.com/software-mansion/react-native-reanimated/pull/11118) by [@tshmieldev](https://github.com/tshmieldev))
- Only the outermost task on a Worklet Runtime decides whether to drain microtasks, so a task nested inside a running worklet no longer drains the microtask queue in the middle of the calling JS. ([#11103](https://github.com/software-mansion/react-native-reanimated/pull/11103) by [@tshmieldev](https://github.com/tshmieldev))
- Add runtime-test-only bindings that keep Serializables alive across a React Native reload. ([#11085](https://github.com/software-mansion/react-native-reanimated/pull/11085) by [@tjzel](https://github.com/tjzel))
- Renamed the `RuntimeManager` registration step to `onRuntimeReady` and asserted that it runs after `onRuntimeCreated`. ([#11077](https://github.com/software-mansion/react-native-reanimated/pull/11077) by [@tjzel](https://github.com/tjzel))
- Merged the two `SerializableRemoteFunction` constructors into one that asserts a `JSScheduler` is given only for Remote Functions hosted on the RN Runtime. ([#11075](https://github.com/software-mansion/react-native-reanimated/pull/11075) by [@tjzel](https://github.com/tjzel))
- Removed `WorkletRuntimeRegistry`, `WorkletRuntimeCollector` and the `__workletRuntimeCollector` global, which `RuntimeIdentity` replaced. ([#11074](https://github.com/software-mansion/react-native-reanimated/pull/11074) by [@tjzel](https://github.com/tjzel))
- Added a `RuntimeIdentity` that identifies every runtime by its owner and runtime id, and tracked alive Worklet Runtimes in `RuntimeManager`, without any reader yet. ([#11072](https://github.com/software-mansion/react-native-reanimated/pull/11072) by [@tjzel](https://github.com/tjzel))
- Let ccache share the Android C++ compile results that use the precompiled header between checkouts at different paths. ([#11047](https://github.com/software-mansion/react-native-reanimated/pull/11047) by [@bartlomiejbloniarz](https://github.com/bartlomiejbloniarz))
- Fixed a typo in the `unpack` JSDoc of `registerCustomSerializable`. ([#10990](https://github.com/software-mansion/react-native-reanimated/pull/10990) by [@tjzel](https://github.com/tjzel))
- Pointed the `runOnRNSync` documentation link to the unreleased docs until the page is released. ([#10970](https://github.com/software-mansion/react-native-reanimated/pull/10970) by [@tjzel](https://github.com/tjzel))
- Bump the React Native dev dependencies to 0.88.0. ([#10952](https://github.com/software-mansion/react-native-reanimated/pull/10952) by [@pawicao](https://github.com/pawicao))
- Configure the Android library with `LibraryExtension` instead of the deprecated `android {}` Gradle DSL. ([#10865](https://github.com/software-mansion/react-native-reanimated/pull/10865) by [@tjzel](https://github.com/tjzel))
- Fail the example app build on use of deprecated APIs in native code. ([#10864](https://github.com/software-mansion/react-native-reanimated/pull/10864) by [@tjzel](https://github.com/tjzel))
- Bump the dev dependency on React Native to 0.88.0-rc.4. ([#10846](https://github.com/software-mansion/react-native-reanimated/pull/10846) by [@pawicao](https://github.com/pawicao))
- Write Oxc instead of OXC in the Oxc plugin messages and docs. ([#10766](https://github.com/software-mansion/react-native-reanimated/pull/10766) by [@tshmieldev](https://github.com/tshmieldev))
- Bump the dev dependency on React Native to 0.88.0-rc.3. ([#10738](https://github.com/software-mansion/react-native-reanimated/pull/10738) by [@pawicao](https://github.com/pawicao))
- Bump the dev dependency on React Native to 0.88.0-rc.2 and add Bundle Mode patches for Metro 0.87.1. ([#10650](https://github.com/software-mansion/react-native-reanimated/pull/10650) by [@pawicao](https://github.com/pawicao))
- Replace ESLint with oxlint for JavaScript and TypeScript linting. ([#10584](https://github.com/software-mansion/react-native-reanimated/pull/10584) by [@tshmieldev](https://github.com/tshmieldev))

## 0.13.0 — 2026-09-18

### 🛠 Breaking changes

- Omit empty worklet closures and export closure-free worklets directly in Bundle Mode without factory wrappers. ([#10517](https://github.com/software-mansion/react-native-reanimated/pull/10517) by [@tshmieldev](https://github.com/tshmieldev))
- Store worklet closures as arrays instead of objects. ([#10506](https://github.com/software-mansion/react-native-reanimated/pull/10506) by [@tshmieldev](https://github.com/tshmieldev))
- Removed the networking preview together with its `FETCH_PREVIEW_ENABLED` feature flag. ([#10250](https://github.com/software-mansion/react-native-reanimated/pull/10250) by [@tjzel](https://github.com/tjzel))
- Remove the Serializable handle - `SerializableInitializer`, `createSerializableInitializer` and the `__init` clone path are gone. `Serializable::ValueType::HandleType` stays in the Compat Stable API enum for ABI compatibility and `extractSerializable` throws for it. ([#10414](https://github.com/software-mansion/react-native-reanimated/pull/10414) by [@tjzel](https://github.com/tjzel))
- `makeShareable` now serializes its value eagerly into a retaining Serializable instead of rebuilding it lazily on each runtime through a handle. ([#10412](https://github.com/software-mansion/react-native-reanimated/pull/10412) by [@tjzel](https://github.com/tjzel))
- Remove worklet context objects from the Babel plugin. ([#10411](https://github.com/software-mansion/react-native-reanimated/pull/10411) by [@tjzel](https://github.com/tjzel))
- Change the C++ `Synchronizable` interface to operate on `std::variant` values. Getters return a `Serializable`, a `double` or a `bool`, and `setBlocking` takes either a `Serializable` or a plain value. ([#10294](https://github.com/software-mansion/react-native-reanimated/pull/10294) by [@tjzel](https://github.com/tjzel))
- Add virtual `setDirty` to the C++ `Synchronizable` interface. `SynchronizableDynamic` throws from it. ([#10295](https://github.com/software-mansion/react-native-reanimated/pull/10295) by [@tjzel](https://github.com/tjzel))

### 🎉 New features

- Add iOS Swift Package Manager support via `Package.swift` and SPM integration metadata in `react-native.config.js`. ([#10472](https://github.com/software-mansion/react-native-reanimated/pull/10472) by [@kacperzolkiewski](https://github.com/kacperzolkiewski))
- Add a standalone networking module for Worklet Runtimes in Bundle Mode, with `XMLHttpRequest` for text and `arraybuffer` responses. ([#10493](https://github.com/software-mansion/react-native-reanimated/pull/10493) by [@tjzel](https://github.com/tjzel))
- Add `Blob` and `FileReader` to the Worklets networking module, and `blob` and `arraybuffer` response types to `XMLHttpRequest`. ([#10494](https://github.com/software-mansion/react-native-reanimated/pull/10494) by [@tjzel](https://github.com/tjzel))
- Add `fetch`, `Headers`, `Request` and `Response` to the Worklets networking module, backed by `whatwg-fetch`. ([#10495](https://github.com/software-mansion/react-native-reanimated/pull/10495) by [@tjzel](https://github.com/tjzel))
- Add `FormData` to the Worklets networking module, with multipart encoding done in JavaScript. ([#10496](https://github.com/software-mansion/react-native-reanimated/pull/10496) by [@tjzel](https://github.com/tjzel))
- Add `AbortController` and `AbortSignal` to the Worklets networking module. ([#10497](https://github.com/software-mansion/react-native-reanimated/pull/10497) by [@tjzel](https://github.com/tjzel))
- Add the `enableNetworking` option to `createWorkletRuntime`. It defaults to `true` and is forced off on runtimes without the Event Loop. ([#10498](https://github.com/software-mansion/react-native-reanimated/pull/10498) by [@tjzel](https://github.com/tjzel))
- Per-runtime caching for `RetainingSerializable`. ([#10264](https://github.com/software-mansion/react-native-reanimated/pull/10264) by [@tshmieldev](https://github.com/tshmieldev))
- Add `isOnUIThread` to the Worklets Stable API. ([#10265](https://github.com/software-mansion/react-native-reanimated/pull/10265) by [@bartlomiejbloniarz](https://github.com/bartlomiejbloniarz))
- Add the fast-path `fixedType` option to `createSynchronizable`. A fixed-type Synchronizable holds a number or a boolean without serialization and exposes `setDirty`, a non-exclusive write that doesn't wait for other `setDirty` calls. ([#10296](https://github.com/software-mansion/react-native-reanimated/pull/10296) by [@tjzel](https://github.com/tjzel))
- The Babel plugin treats `navigator` as a known global: worklets resolve it on their own runtime instead of capturing the main runtime's object by closure. ([#10364](https://github.com/software-mansion/react-native-reanimated/pull/10364) by [@wcandillon](https://github.com/wcandillon))
- Add an OXC port of the Babel plugin for Bundle Mode. ([#9518](https://github.com/software-mansion/react-native-reanimated/pull/9518) by [@tshmieldev](https://github.com/tshmieldev))
- Add `getCurrentThreadId` as public JavaScript API. ([#10441](https://github.com/software-mansion/react-native-reanimated/pull/10441) by [@tjzel](https://github.com/tjzel))
- Autoworkletize the fourth argument of `withTiming` and `withSpring`. ([#10467](https://github.com/software-mansion/react-native-reanimated/pull/10467) by [@piaskowyk](https://github.com/piaskowyk))
- Ship the OXC Worklets plugin as `react-native-worklets/plugin-oxc/babel`, with prebuilt binaries for macOS, Linux and Windows on x64 and arm64. ([#10608](https://github.com/software-mansion/react-native-reanimated/pull/10608) by [@tshmieldev](https://github.com/tshmieldev))

### 🐛 Bug fixes

- Abort the pending jobs of a Worklet Runtime's async queue and event loop from its destructor while the runtime lock is held, so the JSI handles they capture are no longer destroyed on an unrelated thread or under the queue mutex. ([#10580](https://github.com/software-mansion/react-native-reanimated/pull/10580) by [@tjzel](https://github.com/tjzel))
- Native methods on the Worklets module proxy read missing trailing arguments as `undefined` again instead of throwing, which broke `runOnRuntimeSync` and `scheduleOnRuntime` on guest runtimes in Legacy Eval mode. ([#10593](https://github.com/software-mansion/react-native-reanimated/pull/10593) by [@bartlomiejbloniarz](https://github.com/bartlomiejbloniarz))
- Acquire the runtime mutex before destroying a Worklet Runtime so a synchronous call in flight on another thread finishes first. ([#10550](https://github.com/software-mansion/react-native-reanimated/pull/10550) by [@tjzel](https://github.com/tjzel))
- Destroy discarded results of synchronous worklet calls while the runtime lock is still held. ([#10552](https://github.com/software-mansion/react-native-reanimated/pull/10552) by [@tjzel](https://github.com/tjzel))
- Include the React Native version macros through `<React/Utils.h>` when it is available, so `cxxreact/ReactNativeVersion.h` deprecated on React Native `main` no longer breaks the build. ([#10536](https://github.com/software-mansion/react-native-reanimated/pull/10536) by [@tshmieldev](https://github.com/tshmieldev))
- Fix a crash on Android when the React instance is recreated while animations are running - `AnimationFrameQueue` kept delivering frames after `WorkletsModule` was invalidated. ([#10278](https://github.com/software-mansion/react-native-reanimated/pull/10278) by [@shubhamdeol](https://github.com/shubhamdeol))
- Stop `AnimationFrameQueue` from dispatching the rest of a frame batch when `WorkletsModule` is invalidated from inside a frame callback. ([#10464](https://github.com/software-mansion/react-native-reanimated/pull/10464) by [@tjzel](https://github.com/tjzel))
- Fix a data race between `getDirty` and `setBlocking` on a Synchronizable - the pointer holding the value is now read and written atomically. ([#10292](https://github.com/software-mansion/react-native-reanimated/pull/10292) by [@tjzel](https://github.com/tjzel))
- Fix `setBlocking` leaving a Synchronizable locked forever in development builds when the updater function or the serializer throws. ([#10331](https://github.com/software-mansion/react-native-reanimated/pull/10331) by [@tjzel](https://github.com/tjzel))
- Compare the Synchronizable's imperative lock owner with `std::thread::id` instead of comparing `pthread_t` with `==`, which POSIX doesn't define. ([#10349](https://github.com/software-mansion/react-native-reanimated/pull/10349) by [@tjzel](https://github.com/tjzel))
- Added an umbrella header for removed `Serializable.h` file for backwards compatibility with Expo. ([#10390](https://github.com/software-mansion/react-native-reanimated/pull/10390) by [@tjzel](https://github.com/tjzel))
- Fix the umbrella `Serializable.h` header including a non-existent `RetainableSerializable.h` instead of `RetainingSerializable.h`, which made the header fail to compile. ([#10406](https://github.com/software-mansion/react-native-reanimated/pull/10406) by [@tjzel](https://github.com/tjzel))
- Fix build error when Bundle Mode worklet captures JSX name. ([#10409](https://github.com/software-mansion/react-native-reanimated/pull/10409) by [@tshmieldev](https://github.com/tshmieldev))
- Fix `ReferenceError` when a worklet file assigns to `module.exports`. ([#10408](https://github.com/software-mansion/react-native-reanimated/pull/10408) by [@tshmieldev](https://github.com/tshmieldev))
- Stop workletizing getters, setters and constructors. ([#10421](https://github.com/software-mansion/react-native-reanimated/pull/10421) by [@tshmieldev](https://github.com/tshmieldev))
- Fix a crash when serializing objects with a `__proto__` key. ([#10451](https://github.com/software-mansion/react-native-reanimated/pull/10451) by [@tshmieldev](https://github.com/tshmieldev))
- Fix `./gradlew app:build` failing on `:lintAnalyzeDebug` with a K2 UAST crash on `.gradle.kts` build scripts - all lint tasks are now skipped, not only `lintVital*`. ([#10448](https://github.com/software-mansion/react-native-reanimated/pull/10448) by [@tshmieldev](https://github.com/tshmieldev))

### 💡 Others

- Added support for React Native 0.88. ([#10582](https://github.com/software-mansion/react-native-reanimated/pull/10582) by [@pawicao](https://github.com/pawicao))
- In Bundle Mode, evaluate the bundle on the UI Worklet Runtime on a background thread while the RN Runtime evaluates it, instead of on the JS thread in `start`. `bundleModeMetroConfig` prepends a polyfill that triggers it. ([#10490](https://github.com/software-mansion/react-native-reanimated/pull/10490) by [@tjzel](https://github.com/tjzel))
- Create the native side of `WorkletsModule` on a background thread as soon as the module is created, so `installTurboModule` only attaches it to the RN Runtime. ([#10489](https://github.com/software-mansion/react-native-reanimated/pull/10489) by [@tjzel](https://github.com/tjzel))
- Validate the iOS Swift Package Manager integration in CI: the nightly compatibility check now builds the app via SPM on React Native >= 0.87. ([#10511](https://github.com/software-mansion/react-native-reanimated/pull/10511) by [@kacperzolkiewski](https://github.com/kacperzolkiewski))
- Build `nativeLoggingHook` for Worklet Runtimes natively instead of reading React Native's host function from the RN Runtime. ([#10488](https://github.com/software-mansion/react-native-reanimated/pull/10488) by [@tjzel](https://github.com/tjzel))
- Drop the `RCTEventEmitter` base class from `WorkletsModule` on iOS. The module never emitted events, so it now inherits from `NSObject` and declares the `bridge` property itself. ([#10485](https://github.com/software-mansion/react-native-reanimated/pull/10485) by [@tjzel](https://github.com/tjzel))
- Pass arguments to batched UI worklets separately instead of capturing them in wrapper worklets, reducing worklet serialization. ([#10466](https://github.com/software-mansion/react-native-reanimated/pull/10466) by [@tshmieldev](https://github.com/tshmieldev))
- Mark the special-case `__proto__` object reconstruction path as unlikely. ([#10465](https://github.com/software-mansion/react-native-reanimated/pull/10465) by [@tshmieldev](https://github.com/tshmieldev))
- Update the sponsors section in the README. ([#10347](https://github.com/software-mansion/react-native-reanimated/pull/10347) by [@m-bert](https://github.com/m-bert))
- Bump Worklets version to 0.13.0. ([#10221](https://github.com/software-mansion/react-native-reanimated/pull/10221) by [@tjzel](https://github.com/tjzel))
- Split every C++ `Serializable` subclass into a dedicated file under `SharedItems/Serializable/`, with its factory function alongside. No behavior change. ([#10345](https://github.com/software-mansion/react-native-reanimated/pull/10345) by [@tjzel](https://github.com/tjzel))
- Split `Synchronizable` into an interface and a `SynchronizableDynamic` implementation. ([#10293](https://github.com/software-mansion/react-native-reanimated/pull/10293) by [@tjzel](https://github.com/tjzel))
- Remove outdated Worklets Babel plugin README. ([#10350](https://github.com/software-mansion/react-native-reanimated/pull/10350) by [@tjzel](https://github.com/tjzel))
- Document the `fixedType` option and `setDirty` for Synchronizable. ([#10297](https://github.com/software-mansion/react-native-reanimated/pull/10297) by [@tjzel](https://github.com/tjzel))
- Use the built-in Hermes microtask queue on Worklet Runtimes instead of a custom JS implementation. `queueMicrotask` now enqueues native Hermes jobs, the private `__callMicrotasks` global is replaced by `__drainMicrotasks`, and the `_microtaskQueueFinalizers` array is removed. ([#10199](https://github.com/software-mansion/react-native-reanimated/pull/10199) by [@tjzel](https://github.com/tjzel))
- Drain the microtask queue after each `requestAnimationFrame` callback on the UI Runtime, instead of once after the whole batch. ([#10237](https://github.com/software-mansion/react-native-reanimated/pull/10237) by [@tjzel](https://github.com/tjzel))
- Renumber worklet hashes in plugin snapshots so they survive unrelated changes. ([#10420](https://github.com/software-mansion/react-native-reanimated/pull/10420) by [@tshmieldev](https://github.com/tshmieldev))
