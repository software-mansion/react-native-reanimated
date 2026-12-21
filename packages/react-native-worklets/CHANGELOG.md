# Changelog

## Unpublished

<!-- Add a concise entry under the appropriate category. Include links to the pull request and author when available. -->

### 🛠 Breaking changes

- Scheduling between different Worker Runtimes now requires Bundle Mode. ([#12018](https://github.com/software-mansion/react-native-reanimated/pull/12018) by [@tjzel](https://github.com/tjzel))

### 🎉 New features

### 🐛 Bug fixes

- Explicitly require callable worklets during serialization and reject non-callable runtime initializers, and reject return values with worklet hashes in Legacy Eval mode. ([#12018](https://github.com/software-mansion/react-native-reanimated/pull/12018) by [@tjzel](https://github.com/tjzel))

### 💡 Others

## 0.13.3 — 2026-12-15

### 🛠 Breaking changes

### 🎉 New features

- Add the Bundle Mode patches for `metro` and `metro-runtime` 0.87.0. ([#10455](https://github.com/software-mansion/react-native-reanimated/pull/10455) by [@jslok](https://github.com/jslok))

### 🐛 Bug fixes

- Avoid rebasing `require()` calls in Bundle Mode when `require` is lexically shadowed instead of referencing the module loader. ([#11894](https://github.com/software-mansion/react-native-reanimated/pull/11894) by [@tjzel](https://github.com/tjzel))
- Include reconstructed worklet class declarations in the Legacy Eval parameter-default prelude so defaults like `x = new C()` can instantiate worklet classes. ([#11893](https://github.com/software-mansion/react-native-reanimated/pull/11893) by [@tjzel](https://github.com/tjzel))
- Guard the `name` property lookup in `JSLogger::handleJSError` so a throwing `name` getter falls back to `WorkletsError` instead of escaping the Debug error handler. ([#11892](https://github.com/software-mansion/react-native-reanimated/pull/11892) by [@tjzel](https://github.com/tjzel))
- Check in development builds that worklet unpackers were transformed before reading `__initData` in `NativeWorklets`, so a missing Worklets plugin reports itself even when modules load eagerly. ([#11881](https://github.com/software-mansion/react-native-reanimated/pull/11881) by [@tjzel](https://github.com/tjzel))
- Hide the console window that `hermesc` opens on Windows for each worklet compiled to Hermes bytecode. ([#11711](https://github.com/software-mansion/react-native-reanimated/pull/11711) by [@Alauddinkhan29](https://github.com/Alauddinkhan29))
- Fix worklets in Legacy Eval Mode not seeing captured values in parameter defaults. ([#11647](https://github.com/software-mansion/react-native-reanimated/pull/11647) by [@tjzel](https://github.com/tjzel))
- Fix the worklet plugins failing on an object method worklet that uses an outer binding of the same name. ([#11640](https://github.com/software-mansion/react-native-reanimated/pull/11640) by [@tjzel](https://github.com/tjzel))
- Autoworkletize the inline `withCallback`, `custom` and `progressAnimation` functions of `SharedTransition` builder chains, and layout animation callbacks after `reduceMotion`, `dampingRatio` or `withTargetValues`, in the Babel and Oxc plugins. ([#11283](https://github.com/software-mansion/react-native-reanimated/pull/11283) by [@pawicao](https://github.com/pawicao))
- Autoworkletize worklet callbacks of `runOnRuntimeAsyncWithId`, `createWorkletRuntime`, `createShareable`, `registerCustomSerializable`, the `withTiming` `easing` option and `useHandler` in the Babel and Oxc plugins. ([#11083](https://github.com/software-mansion/react-native-reanimated/pull/11083) by [@tjzel](https://github.com/tjzel))
- Rebase relative `require()` calls inside worklet bodies in Bundle Mode also in files that are not in `importForwarding.relativePaths`. ([#10935](https://github.com/software-mansion/react-native-reanimated/pull/10935) by [@tjzel](https://github.com/tjzel))
- Fix a worklet that assigns to a captured variable failing with `invalid assignment left-hand side` on Hermes when Bundle Mode is disabled. ([#10889](https://github.com/software-mansion/react-native-reanimated/pull/10889) by [@tshmieldev](https://github.com/tshmieldev))
- Keep the library prefix in the names the Oxc plugin gives worklets under `node_modules` when the path uses Windows separators. ([#10856](https://github.com/software-mansion/react-native-reanimated/pull/10856) by [@YevheniiKotyrlo](https://github.com/YevheniiKotyrlo))
- Stop the Babel plugin reading every worklet's sources off disk to fill `sourcesContent`, a field it deletes again before returning the map, so a source that is not on disk no longer aborts the whole transform. ([#10510](https://github.com/software-mansion/react-native-reanimated/pull/10510) by [@YevheniiKotyrlo](https://github.com/YevheniiKotyrlo))
- Run the worklet transform self-test before installing the unpackers, so a missing Babel plugin reports itself instead of throwing on an undefined value. ([#11705](https://github.com/software-mansion/react-native-reanimated/pull/11705) by [@Alauddinkhan29](https://github.com/Alauddinkhan29))
- Report a worklet whose module cannot be loaded on a Worklet Runtime as a JavaScript error instead of aborting the app in development builds. ([#11594](https://github.com/software-mansion/react-native-reanimated/pull/11594) by [@tjzel](https://github.com/tjzel))
- Bundle Mode works with Metro `inlineRequires` disabled, and `getBundleModeMetroConfig` no longer forces it. ([#10862](https://github.com/software-mansion/react-native-reanimated/pull/10862) by [@tjzel](https://github.com/tjzel))
- Fix RegExp, Error and typed array Serializables being serialized again when passed to `createSerializable`. ([#10771](https://github.com/software-mansion/react-native-reanimated/pull/10771) by [@tshmieldev](https://github.com/tshmieldev))
- Stop a Worklets `XMLHttpRequest` that was aborted or reopened after `send` to a non-HTTP URL from later firing a stale `error` and failing the next request. ([#10731](https://github.com/software-mansion/react-native-reanimated/pull/10731) by [@ahmdshrif](https://github.com/ahmdshrif))
- Fall back to a timer in web `scheduleOnUI` and `runOnUIAsync` when `requestAnimationFrame` is unavailable, such as during server-side rendering in Node.js. ([#10667](https://github.com/software-mansion/react-native-reanimated/pull/10667) by [@robhogan](https://github.com/robhogan))
- Errors thrown on a Worklet Runtime while it loads its bundle, applies a Fast Refresh update, loads a custom serializable or initializes a synchronous Shareable now reach the caller as regular errors instead of crashing the app. ([#11694](https://github.com/software-mansion/react-native-reanimated/pull/11694) by [@tjzel](https://github.com/tjzel))
- In Debug builds, a job of a batch scheduled on the UI Runtime that fails to deserialize no longer drops the remaining jobs of the batch, and native errors of scheduled jobs name the runtime they come from. ([#11696](https://github.com/software-mansion/react-native-reanimated/pull/11696) by [@tjzel](https://github.com/tjzel))
- Report JS errors thrown while a worklet scheduled on a Worklet Runtime is deserialized in Debug builds instead of crashing the app. ([#11684](https://github.com/software-mansion/react-native-reanimated/pull/11684) by [@tjzel](https://github.com/tjzel))
- Fix a crash when `runOnRuntimeSync`, `runOnRuntimeSyncWithId` or `runOnUISync` threw an error object that belonged to the target runtime instead of the calling runtime. ([#11481](https://github.com/software-mansion/react-native-reanimated/pull/11481) by [@tjzel](https://github.com/tjzel))
- Keep running the other `requestAnimationFrame` callbacks of a frame and their microtasks when one of them throws, report each error, and stop leaking timer callbacks that throw, on the UI Runtime and on Worker Runtimes. ([#11546](https://github.com/software-mansion/react-native-reanimated/pull/11546) by [@tjzel](https://github.com/tjzel))
- Fix a UI thread deadlock when a UI-thread caller scheduled a UI job while jobs from other threads were queued. ([#11552](https://github.com/software-mansion/react-native-reanimated/pull/11552) by [@sergeich](https://github.com/sergeich))
- Preserve UI job order when scheduling work from the UI thread. ([#11439](https://github.com/software-mansion/react-native-reanimated/pull/11439) by [@tjzel](https://github.com/tjzel))
- Report an error thrown by a microtask at the checkpoint of a scheduled worklet the same way as an error thrown by the worklet, instead of crashing the app in debug builds. ([#11421](https://github.com/software-mansion/react-native-reanimated/pull/11421) by [@tjzel](https://github.com/tjzel))
- Fix the UI runtime frame loop running on every vsync on Android when React starts without an Activity and no headless JS task is active. ([#11400](https://github.com/software-mansion/react-native-reanimated/pull/11400) by [@tjzel](https://github.com/tjzel))
- Stop the Android dev bundle download in Bundle Mode from blocking forever when the development server stops sending data. ([#11167](https://github.com/software-mansion/react-native-reanimated/pull/11167) by [@tjzel](https://github.com/tjzel))
- Fix a crash in release builds when the initializer passed to `createWorkletRuntime` throws. ([#10774](https://github.com/software-mansion/react-native-reanimated/pull/10774) by [@tshmieldev](https://github.com/tshmieldev))
- Accept Groovy `GString` values for `ndkVersion` and `ndkPath` from the root Gradle project instead of ignoring them. ([#10544](https://github.com/software-mansion/react-native-reanimated/pull/10544) by [@piaskowyk](https://github.com/piaskowyk))
- Report "\[Worklets] Runtime id must be a number." in Debug builds when a Worklets API receives a runtime id that is not a number. ([#11512](https://github.com/software-mansion/react-native-reanimated/pull/11512) by [@tjzel](https://github.com/tjzel))
- Fix a Shareable treating a new Worker Runtime as its host when the new runtime reuses the memory address of the destroyed host runtime. ([#11140](https://github.com/software-mansion/react-native-reanimated/pull/11140) by [@tjzel](https://github.com/tjzel))
- Fix crashes and use-after-free errors when a Worklet Runtime is created at the memory address of a destroyed one: Worklets now identify runtimes by their React Native instance and runtime id instead of their address, so values cached for a destroyed runtime, Remote Functions hosted on it and Networking callbacks are never read or released through another runtime. ([#11073](https://github.com/software-mansion/react-native-reanimated/pull/11073) by [@tjzel](https://github.com/tjzel))

### 💡 Others

- Run timer callbacks on Worker Runtimes through the same scheduling path as scheduled worklets. ([#11542](https://github.com/software-mansion/react-native-reanimated/pull/11542) by [@tjzel](https://github.com/tjzel))
- Restricted UI queue draining to platform scheduler implementations. ([#11589](https://github.com/software-mansion/react-native-reanimated/pull/11589) by [@tjzel](https://github.com/tjzel))
- Check in Debug builds that the runtime ids which JS passes to native Worklets methods are valid integers. ([#11170](https://github.com/software-mansion/react-native-reanimated/pull/11170) by [@tjzel](https://github.com/tjzel))
- Replaced the test-only `getAliveRuntimeCount()` binding with `isRuntimeAlive(runtimeId)`, which checks if one Worklet Runtime is destroyed. ([#11163](https://github.com/software-mansion/react-native-reanimated/pull/11163) by [@tjzel](https://github.com/tjzel))
- Removed `WorkletRuntimeRegistry`, `WorkletRuntimeCollector` and the `__workletRuntimeCollector` global, which `RuntimeIdentity` replaced. ([#11074](https://github.com/software-mansion/react-native-reanimated/pull/11074) by [@tjzel](https://github.com/tjzel))
- Added a `RuntimeIdentity` that identifies every runtime by its owner and runtime id, and tracked alive Worklet Runtimes in `RuntimeManager`, without any reader yet. ([#11072](https://github.com/software-mansion/react-native-reanimated/pull/11072) by [@tjzel](https://github.com/tjzel))

## 0.13.2 — 2026-11-30

### 🛠 Breaking changes

### 🎉 New features

### 🐛 Bug fixes

- Replace Bundle Mode worklet files in one step, so a Metro transform running in parallel never reads an empty or partial file. ([#11612](https://github.com/software-mansion/react-native-reanimated/pull/11612) by [@tjzel](https://github.com/tjzel))

### 💡 Others

## 0.13.1 — 2026-10-26

### 🛠 Breaking changes

### 🎉 New features

### 🐛 Bug fixes

- Fix the Jest resolver resolving web implementations for every module of packages that peer-depend on Worklets, such as Reanimated, when installed with pnpm. ([#10821](https://github.com/software-mansion/react-native-reanimated/pull/10821) by [@ryanlntn](https://github.com/ryanlntn))

### 💡 Others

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
