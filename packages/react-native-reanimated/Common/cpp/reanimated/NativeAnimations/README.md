# Native animation host

This directory holds the shared playback boundary of native animations: CSS transitions and layout, entering, and exiting animations play here on the platform animation API (Core Animation on iOS, `ValueAnimator` on Android) instead of on the frame loop of Reanimated. This file is for maintainers. Users read `docs/docs-reanimated/docs/guides/feature-flags.md`.

Paths are relative to `packages/react-native-reanimated`; short paths such as `LayoutAnimations/NativeLayoutTracks.cpp` start at `Common/cpp/reanimated/`; paths that start with `apps/`, `docs/`, or `AGENTS.md` are relative to the repository root. Read the code of a named symbol before you change the behavior.

## 1. Domain adapters and shared service duties

- One host for each Reanimated module: `NativeAnimationHost::create` in `apple/reanimated/apple/native/PlatformDepMethodsHolderImpl.mm` and in `android/src/main/cpp/reanimated/android/NativeProxy.cpp`. The app has a host only when one of the four static flags is on (`IOS_CSS_CORE_ANIMATION`, `IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION`, `ANDROID_CSS_PLATFORM_TRANSITIONS`, `ANDROID_NATIVE_LAYOUT_ANIMATIONS`).
- The host (`NativeAnimationHost.h`) owns the records of active commands and tracks, validates a request (`validate`), resolves conflicts between owners (`conflictingTracks`, `hasPriorityOver` in `NativeAnimationHost.cpp`), starts and stops platform playback, and gives each command one result. It does no frame-driven work, plays no CSS animation, and has no write-control filter.
- A domain adapter is a `NativeAnimationClient` (`NativeAnimationRequest.h`). It builds the tracks, picks the route before the start, and keeps the domain rules:
  - Layout: `NativeLayoutGroups` (`Common/cpp/reanimated/LayoutAnimations/NativeLayoutGroups.h`) is the client of one surface. `LayoutAnimationsProxy` builds the tracks (`startNativePlayback`) and hands an animation to the frame driver (`continueOnFrameDriver`, `transferToFrameDriver`).
  - CSS: `CSSHostTransitionBackend` (`Common/cpp/reanimated/CSS/core/transition/CSSHostTransitionBackend.cpp`) routes one property of one transition run. The route tables are `apple/reanimated/apple/CSS/REACSSPlatformRouteTable.mm` and `android/src/main/cpp/reanimated/android/CSS/AndroidCSSRouteTable.cpp`.
- The platform (`NativeAnimationPlatform.h`) refuses or realizes a track on a mounted view, plays it, stops it with a stop mode, and reports the physical end. Apple: `CoreAnimationPlatform` in `apple/reanimated/apple/NativeAnimations/REANativeAnimationPlatform.mm`. Android: `AndroidNativeAnimationPlatform` in `android/src/main/cpp/reanimated/android/NativeAnimations/`, which drives the Kotlin `NativeAnimationExecutor` (`android/src/main/java/com/swmansion/reanimated/nativeAnimations/`).
- `USE_LEGACY_LAYOUT_ANIMATIONS_PROXY` gives layout no native route: `LayoutAnimationsProxy_Legacy` has no host. The `LayoutAnimationsProxy` constructor takes the host only when `hasNativeLayoutRouteFlag()` (`NativeLayoutRoute.h`) is true.

## 2. Common values, timing, targets, handles, and claim keys

- `AnimationHandle` (`NativeAnimationIdentity.h`): surface, tag, `AnimationOwner`, generation. A new command takes a new generation; a retired handle is never used again. The layout generation is the build id from the one process-wide counter `makeBuildId` (`LayoutAnimationsProxy.cpp`). The host rejects a handle that it has already with `StaleIdentity` (`admit`).
- `TrackKey` is a handle and an `AnimationTarget`. It identifies a track, so a late event of an old command cannot reach its replacement.
- `AnimationTarget` lists the targets. `targetsOverlap`: `Position` overlaps its two axes, `Size` overlaps its two dimensions, every other target overlaps only itself. Layout uses `Opacity`, `PositionX`, `PositionY`, `Width`, `Height`, `Transform` (`leafTarget` in `LayoutAnimations/NativeLayoutTracks.cpp`).
- Values (`NativeAnimationValue.h`): `AnimationValue` (scalar, point, size, color) and `AnimationTransform` (an ordered operation list). A start is an explicit value, `CurrentVisualValue`, or `VisualValueIfInterrupting` (`AnimationStart`). Layout always gives an explicit start; CSS gives `VisualValueIfInterrupting`.
- Timing (`NativeAnimationTiming.h`): `LinearTiming`, `CubicBezierTiming`, `StepsTiming`, `LinearStopsTiming`, `SpringTiming`. Each segment of a timeline has its own timing (`TimelineSegment` in `NativeAnimationTrack.h`).
- `AnimationTrack` (`NativeAnimationTrack.h`): target, body (`ValueTimeline` or `TransformTimelines`, one timeline for each operation), delay, duration, and `EndpointPolicy`:
  - `MountedModelMustMatchEndpoint`: the mounted model already has the end value. Layout entering and layout animations.
  - `ExecutorCommitsEndpoint`: the platform writes the end value to the model before playback. CSS.
  - `HoldWithoutCommit`: the end value stays on screen with no model write until the owner cancels the track. Layout exiting and CSS holds.
- The layout build summary comes from JS: `build` in `src/layoutReanimation/animationsManager.native.ts` (type `LayoutAnimationBuildSummary` in `src/commonTypes.ts`). The leaf form is `summarizeNativeLeaf` (`src/layoutReanimation/nativeLeaves.ts`), the easing fit is `fitEasingCurve` (`src/animation/nativeEasingCurve.ts`), and the spring form is `describeNativeSpring` (`src/animation/nativeTiming.ts`), only inside `SPRING_GATES` (`nativeLeaves.ts`).
- The builder gets its values from `layoutAnimationValues` (`LayoutAnimations/LayoutAnimationsProxyCommon.cpp`). A laid-out value nearer than `LAID_OUT_NOISE` to the pixel grid goes on the grid, so float noise of Yoga does not start a size track. A key of a live leaf, and a key in which the current view of a frame-driven animation differs from its final view (`animatedLayoutKeysOf`), keeps its current value; target values always go through the snap.

## 3. Fallible construction and mounted-target validation

A native start passes a build check and a mounted-target check. A build refusal sends the whole animation to the frame driver. A mounted-target rejection ends the command with `false`.

1. Build, before the mount report: `makeNativeLayoutTracks` (`NativeLayoutTracks.h`) gives the tracks or the first `NativeLayoutRefusal`. The limits are `NativeLayoutLimits` (`LayoutAnimations/NativeLayoutLimits.h`); JS checks them first and names the exceeded limit (`exceededLimit`). The build also checks that the end of each entering or layout track is the value that the mount gives the view (`endsAtMountedValue` in `makeTrack`); a different end is `EndpointMismatch`, and the animation plays on the frame driver. For example, on Apple, `FlipIn*` ends at a transform that the view does not have.
1. Mounted target, in the mount report: `NativeAnimationPlatform::resolve` finds the mounted view, checks each `MountedModelMustMatchEndpoint` end against the mounted model again, and gives a `MountedAnimation` or an `AnimationResultReason`. A rejection here ends the command with `Rejected` and no frame-driven fallback: the layout callback gets `false` one time and the view shows its final state. On Android, a CSS transition that the host rejects after the start has a test of its trace only (`Received > Ended:Rejected:TargetUnavailable`), not of the loop continuation, its carried time, or its first drawn frame; a possible trigger, found by reading only, is a scale change between the JS start and the UI drain. No production trigger of this rejection is known; the build refuses the known cases first.

`NativeAnimationPlatform::unsupportedTargetCause` is the static check of the platform: it reads the track and the props and layout metrics of the `ShadowView`, no mounted state, so the build calls it (`makeTrack`) and `NativeLayoutGroups::canContinueOn` calls it again for new props during a group. It gives the first `UnsupportedTargetCause` in the order of its clauses. Apple: timing kind and spring form, a size below 0, a size change of a view with no view props (`NotViewKind`), an opacity filter, a size change of a component that is not `View`, a size change whose picture does not follow the bounds (`pictureFollowsBounds`), a transform of a component other than `View`, `Paragraph`, or `Image` (`playsTransform`), a size-dependent transform, edge antialiasing (`hasEdgesOfFrameDriver`). Android: animators that the system turns off (`animatorsEnabled`), timing kind, target kind, API level (moving geometry needs API 29, `targetCause`), a transform with an operation that is not planar (`isPlanar`), a size track that leaves one pixel of the mounted size (`staysInOnePixelOfMountedSize`), a skew, a singular matrix, or a size-dependent transform in moving geometry (`movingGeometryCause`).

The development trace gives a build refusal as `LayoutBuildFailed` with `buildFailure`, and `buildFailureCause` for `UnsupportedTarget` (the clause) and `ResourceLimit` (the limit name). A start that layout refuses before it has a build summary gives `LayoutStartRefused` with `startRefusal` (`NativeStartRefusal` in `NativeLayoutRoute.h`). These are the keys that JS reads (`ReanimatedModuleProxy.cpp`).

Before the JS build, `startNativePlayback` asks `NativeAnimationHost::playsSizeChange` about the old and new frame. Android refuses a width or height difference over one physical pixel (`AndroidNativeAnimationPlatform::playsSizeChange`); Apple allows it. The refusal is `LayoutStartRefused` with `SizeBeyondOnePixel`. This check uses the frame size, not the values of an entering or exiting builder. The later track check still applies.

The build receives `NativeLayoutPlatformRules` from the host. On Android API 29 and later, `movesOnlyPlanarTransforms` lets JS refuse a moving `rotateX`, `rotateY`, or `perspective` before an easing fit (`hasMovingNonPlanarTransform` in `nativeLeaves.ts`). JS still calls the builder and keeps its result for the frame driver. It returns `refusedTarget: NonPlanarTransform`. Before conversion, `nativeLayoutSummaryRefusal` (`NativeLayoutTracks.cpp`) reads this cause, resource limits, an empty leaf list, initial-only keys, and `jumpsAfterDelay`. A refusal records `LayoutBuildFailed`; it makes no native tracks. The later platform checks still handle forms that this early check cannot classify.

## 4. Routes: direct, structured, sampled, and frame-driven

- Direct: one timing on one track: linear, cubic Bezier, or a supported spring.
- Structured: `withSequence`, `Keyframe`, and transform operations with their own delays, durations, or easings. Each leaf is one track on its declared times; a transform has one timeline for each operation (`TransformTimelines`). The segment sum of one animation has the limit `NativeLayoutLimits::segments`.
- Sampled: there is no sampler. An easing function that is not linear or Bezier is fitted with cubic Bezier pieces (`fitEasingCurve`); a fitted easing is a structured track. A function with no fit at the tolerance of `nativeLeaves.ts` stays frame-driven (`UnsupportedTiming`). The point tolerance of a rotation uses the size of the view and not its scale: under a scale change in the same transform, a corner can be off by more than the tolerance (0.4575 pt against 0.25 pt for 180 deg with `Easing.bounce` and a scale from 1 to 3). The fit of a function object is kept for later builds, so the native route takes an easing function as a pure function of its argument.
- Frame-driven: every refused form, all of the animation. Shared element transitions and progress transitions never take the native route (`startSharedTransition`, `startProgressTransition` in `LayoutAnimationsProxy.cpp` go to the frame driver).
- Admission before the build (`LayoutAnimationsProxy::admitsNativeStart`, `nativeStartRefusal`): the proxy has a host, the light node is mapped, the exit state matches the type, the frame driver has no animation of the view, no shared transition hides the view, and the pull runs in a mount that has a report (`mountReportOfPull`). An entering view must also mount in a window (`admitsNativeEnteringStart`, `mountsInWindow`): each ancestor that the same transaction inserts must be a plain `View` with no `removeClippedSubviews`, and the first older ancestor must be in a window and must not remove clipped subviews. So a view under a new `Modal` or a new `ScrollView` stays frame-driven.
- Android: `mountReportOfPull` gives a report only when React Native pulls on the mount thread (`pullsOnMountThread` in `Compat/ReactNativeFeatureFlagsCompat.h`: `enableMountingCoordinatorPullModelAndroid` and `enableAccumulatedUpdatesInRawPropsAndroid`). In the push model each layout animation is frame-driven.

`recordLayoutRequest` counts Layout requests for each view over the last second (`LayoutRequestRates`, limit `RequestsPerSecond = 20`). From the twentieth request, the view uses the frame driver until the rate drops. This check runs before the native build and records `LayoutStartRefused:RequestRate`. Entering and exiting starts do not use this rate check. An animation whose summarized tracks all have zero duration and at least one positive delay also stays frame-driven (`jumpsAfterDelay` in `animationsManager.native.ts`, `UnsupportedTrackForm` from `nativeLayoutSummaryRefusal`). An immediate zero-duration animation can still play natively.

## 5. Dispatch and platform UI context rules

| Code fact | Source |
| --- | --- |
| `start`, `cancel`, and `closeSurface` enqueue work. Any thread can call them. | `NativeAnimationHost::start`, `cancel`, `closeSurface` |
| `post` pushes under `queueMutex_` and releases it before `postToUIThread`. | `NativeAnimationHost::post` |
| `drain` selects `mountReports_` before `queue_`, removes one operation under `queueMutex_`, and releases it before the call. | `NativeAnimationHost::drain` |
| Apple posts to the main dispatch queue. Android posts an asynchronous message to its main handler. | `postToUIThread` in `apple/reanimated/apple/NativeAnimations/REANativeAnimationPlatform.mm`; `requestDrain` in `android/src/main/java/com/swmansion/reanimated/nativeAnimations/NativeAnimationExecutor.kt` |

`mountReports_` holds the client reports of mounted operations; `queue_` holds queued host operations. These facts describe the host queue mutex. They do not assert that another thread holds no other lock.

- `runAfterMount` runs in the platform report of a mount, inline. Its operations are `MountedStart`, `MountedStop`, and `MountedModel` (`NativeAnimationHost.h`). It runs each one before it returns, so the mounted state, each stop, and each new playback reach the screen in one platform transaction. Its client reports go to `mountReports_`.
- Layout collects the operations of a pull in `currentPull_` (`LayoutAnimationsProxy.h`, `PullRecord`) and gives them to the host in `surfaceDidMount`. A stop that the pull decides (a hand-over, a removal, a hide by a shared transition) is a `MountedStop` of that pull (`stopAfterMount`), so it reaches the screen with the mount.
- Apple: the pull, the mount, and the mount report are one call of the mounting manager (`CoreAnimationPlatform::mountReportOfPull`; report from `didMountComponentsWithRootTag` in `apple/reanimated/apple/REAMountObserver.mm`).
- Android: the mount report is the dispatch of mount items, from `willMountItems` to `didMountItems` (`android/src/main/java/com/swmansion/reanimated/NativeProxy.kt`, `AndroidNativeAnimationPlatform::willMountItems`, `didMountItems`). A pull outside a dispatch admits no native start. `MountedModel` changes the model of a live Android track (`modelDidChange`); Apple keeps the model in the layer and does nothing.
- Not tested: a mount report inside a client delivery of a drain operation.

## 6. Cancel, continuity transfer, physical events, and surface closure

- Stop modes (`TrackStopMode`): `SettleToModel` shows the model again (layout, surface closure, mounted stops); `KeepVisibleValue` writes the value on screen to the model first (CSS stops).
- Continuity: a layout start on a view with live native tracks captures the value of each live leaf from the build graph at the start time of the batch (`buildLayoutAnimation`, trace `LayoutLeafCaptured`), not from the presentation layer. A leaf that continues a live leaf has no new track. A continuation that only the frame driver can repeat (for example a delayed leaf on a live key) is `UnsupportedContinuation` (`relateToLiveLeaf` in `nativeLeaves.ts`, `needsFrameDriver` in `animationsManager.native.ts`), and the frame driver continues on the timeline of the build. An exit that replaces a live leaf is `UnsupportedContinuation` too (`replacesLiveLeaf`): the frame driver starts it from the live value, as for an exit that interrupts a frame-driven animation.
- Replacement start (iOS, tvOS): a leaf that replaces a live leaf with a timing that has a duration above 0 and starts at the captured value moves linearly to the value of the replaced leaf at a later time, then plays its curve from there (`replacementLeadMsOf` in `animationsManager.native.ts`, `withReplacementLead` in `nativeLeaves.ts`). The lead is an estimate from iPhone videos; it is not measured on tvOS. The curve starts one refresh period after the command origin in a frame callback, two outside one; the refresh is `replacementLeadRefreshMs` of the platform (`1000 / UIScreen.maximumFramesPerSecond`, not the active rate; 0 on Android). The track ends later by the lead, and the group callback up to the lead. A command or a hand-over before the curve starts gets the start value of the curve, so a frame driver that continues it can end up to the lead early; a platform removal after a led replacement gives the frame driver the timeline from the command origin; a `transform` leaf starts at the command.
- Write control: there is none. A write by another writer (a React commit, an animated style, CSS, a synchronous prop) changes the model. An opacity, size, or transform track keeps the screen until it ends, then the model shows. A position track adds its offset to the model, so a position write shows at once (`makeOffsetMember` on Apple, `GeometryWriter.kt` on Android). The trace has no write-policy event.
- Physical events: the platform reports each end through the track end listener (`NativeAnimationHost::onPlatformTrackEnded`). `finished == false` is a removal that the host did not ask for (`TrackEnd::PlatformRemoved`). The layout client then gives the group to the frame driver (`NativeLayoutGroups::onTrackEnded`, `removeForFrameDriver`), and the callback gets `true` at the natural end.
- Surface closure: `ReanimatedMountHook::shadowTreeDidUnmount` calls `closeSurface`. `runCloseSurface` records `SurfaceClosed` and stops each command of the surface with `SettleToModel`; a command with no result ends `SurfaceDestroyed`. A queued `start` (the CSS form) for a surface that does not run ends `SurfaceDestroyed` with no admission (`runStart`).
- Development trace (`NativeAnimationTrace.h`): compiled only without `NDEBUG` or with `REANIMATED_RUNTIME_TEST_HOOKS`; UI thread only; the recorder keeps the newest 1024 events (`TraceRecorder::Capacity`). The transfer to the frame driver shows as, for example, `LayoutLeafCaptured`, `LayoutBuildFailed` with `UnsupportedContinuation`, `TrackEnded` with `finished` false, and `FrameUpdateMounted`. A mount report records one `LayoutMountReported` for each of its non-empty pulls, at its end; it does not prove pixels.

`TrackEndIgnored` marks a platform end that reached the host after a stop or a replacement removed the track; no client gets a report. The test helper `takeTrace` (`apps/common-app/runtime-tests/reanimated/tests/nativeAnimationObservation.ts`) drops it unless a test asks for it, because it marks a race. `conflictHandle` names the other command of a conflict: the replacement on the ends of a replaced command, and the active command on an `OwnershipDenied` rejection. A replaced track that has reported its end, of a command that has its result, gives no event.

- Known limits: on Android, during a native opacity track, `view.alpha` holds a React write from the mount to the next pre-draw repair (`PreDrawReconciler.kt`). After the frame driver takes an Android transform track, the view keeps the end rotation of the track until the next commit; cause not tested.

## 7. Partial replacement and exactly-once results

- One logical group for each view (`NativeLayoutGroups`): the physical tracks of the current layout animation and the build whose callback they complete. A new request becomes the group. The tracks of the old group that the request does not replace join it with their keys; the old group ends with `false` (`NativeLayoutGroups::start`).
- The host replaces only the overlapping tracks (`conflictingTracks`, `releaseReplacedTracks`). A command keeps its records until each of its tracks ended.
- Owner priority (`hasPriorityOver`): layout wins over CSS; CSS wins over CSS; CSS never replaces layout. A request that loses ends `Rejected` with `OwnershipDenied`.
- Each command has one terminal result (`onAnimationEnded`; `Command::hasResult` in `NativeAnimationHost.h`). A later event of that command gives no second result. `endTrack` gives the result when the last track ends: `Finished`, or `Interrupted` with `PlatformRemoved`. A replacement gives the old command `Interrupted` at once (`releaseReplacedTracks`).
- Layout gives one callback for each build (`NativeLayoutBuildEnd::callbackResult`); the trace event `ClientEnded` marks the result that the host gives the layout client. A build stays on the UI runtime until the host has no track of it and its callback has its result.

## 8. Retained-exit admission and layout cleanup

- A native exit uses `HoldWithoutCommit` (`startNativePlayback`). An exit track with no duration is refused (`UnsupportedTrackForm`, `makeTrack`), because the host has no playback of its own for it.
- The group gives its callback `true` when each track reached its end, and keeps the held tracks (`Member::isHeld`, `finishIfPlayed`). The removal mount cancels the group; that cancel gives no second result. `completeNativeExits` lets the view leave.
- An Entering or Layout start on an exiting view starts nothing native (`ExitStateMismatch` in `nativeStartRefusal`). A platform removal of an exit gives the exit to the frame driver. A mounted rejection of an exit gives `false` one time and the view leaves.
- `clearSurfaceState` (`LayoutAnimationsProxy.cpp`) clears the layout configuration of each mapped light node with `clearLayoutAnimationConfig`, the surface records, request rates, and native groups. Each group callback with no result gets `false`. This prevents configuration growth when Android stops a surface without a teardown pull.
- A view that React mounts and removes between two pulls gets no `Create` and no `Delete`. The wrapper of `AnimatedComponent` reports the deletion of a component with a layout animation configuration (`layoutAnimationViewDidUnmount`) from an insertion effect cleanup, so a Suspense or Activity hide sends no report; a remount removes the report (`layoutAnimationViewDidMountAgain`). The next pull, and `clearSurfaceState`, clear the configuration of each reported view that has no light node and that the pull does not delete (`forgetViewsThatNeverMounted` in `LayoutAnimationsProxy.cpp`).
- On iOS, retained exit views directly under a stopped surface root can stay in the component view registry. The lifecycle tests record this base behavior with `KEEPS_ROOT_EXIT_VIEWS_AT_SURFACE_STOP` (`nativeLayoutLifecycle.test.tsx`). They do not prove that every retained view leaves the registry at surface stop.
- No guard object holds a retained exit, so the trace has no event for a hold, its refusal, or its release.

## 9. How to add a target or a platform form

1. Common: add the target to `AnimationTarget` and, if it overlaps another target, set the overlap in `contains` (`NativeAnimationIdentity.cpp`). Add its case to `valueMatchesTarget` (`NativeAnimationValue.cpp`), and a value type to `AnimationValue` only if no existing one fits.
1. Domain build: for layout, the JS leaf form (`summarizeNativeLeaf`) with its Jest tests (`__tests__/`), the key in `LEAF_KEYS`, its value in `leafValue`, and its conversion in `makeTrack` (`NativeLayoutTracks.cpp`), and its segment count in `segmentCountOf` (`animationsManager.native.ts`) if the form adds segments. For CSS, the route table of each platform.
1. Apple: the clause in `CoreAnimationPlatform::unsupportedTargetCause`, the key path and the member of the play path in `REANativeAnimationPlatform.mm`, the endpoint check (`modelMatchesEndpoint`), and the sample.
1. Android: the clause in `AndroidNativeAnimationPlatform::targetCause` (state the API level), the track encoding (`encodeTracks`; Kotlin `TrackEncoding.kt`, `TrackBufferParser.kt`), the writer and the binding (`android/src/main/java/com/swmansion/reanimated/nativeAnimations/`), the endpoint check (`modelEndsAt`), and the sample.
1. A new refusal clause: a value in `UnsupportedTargetCause` and its name in `toString` (`NativeAnimationTrace.cpp`).
1. Tests: a native case and a negative route case next to it in the runtime tests (`apps/common-app/runtime-tests/reanimated/tests/layoutAnimations/`), with the platform difference as a constant of `nativeLayoutTestKit.tsx` (for example `PLAYS_SIZE_CHANGE`, `PLAYS_3D_OPERATIONS`, `PLAYS_MOVING_GEOMETRY`). If the route of a preset changes, update `__tests__/nativeLayoutRoutePins.test.ts`.
1. Docs: the flag sections of `docs/docs-reanimated/docs/guides/feature-flags.md` if users can see the change, and a changelog fragment (`changelog/<slug>.<type>.md`).

A new timing kind: its type in `NativeAnimationTiming.h`, its conversion in `NativeLayoutTracks.cpp`, and the timing check and playback of each platform (`timingsCause` on Apple, `kAnimatorTimingKinds` and `playbackCause` on Android).

## 10. How to reproduce route, correctness, and performance tests

Builds:

- The runtime tests use the test hooks. A build without `NDEBUG` has them. `REANIMATED_RUNTIME_TEST_HOOKS` keeps them in an optimized build (iOS configurations with `RuntimeTests` at the end of the name, `apps/fabric-example/ios/Podfile`; Android Gradle property `reanimatedRuntimeTestHooks`, `android/build.gradle.kts`). A production build has no trace, no sample, and no hook.
- The example app turns on the four static flags (`apps/fabric-example/package.json`). Change a static flag, then run `pod install` and build again (iOS). To test the frame-driven route, build with the layout flag off.
- Android: the native layout route needs the pull model of React Native. The runtime-tests driver builds with `--mount-thread-pull`, by default the value of `ANDROID_NATIVE_LAYOUT_ANIMATIONS` of the example app (Gradle property `fabricExampleMountThreadPull`, read in `apps/fabric-example/android/app/build.gradle`). It has no effect with `--skip-build`.

Runs (`AGENTS.md`, "Tests"):

```sh
yarn workspace fabric-example runtime-tests --library reanimated --platform ios --udid <udid> --only 'native layout route,native layout starts'
yarn workspace fabric-example runtime-tests --library reanimated --platform android --serial <serial> --only 'native layout presets'
```

- A cabled iPhone: `--device <udid> --team <id>`, and `--bundle-id <id>` when the team cannot sign the default identifier (help text of `apps/fabric-example/scripts/runtime-tests-server.js`). The app reaches Metro and the report server through the USB tunnel.
- The suites of the native route are the `native layout ...` and `css native transition...` rows of `apps/common-app/runtime-tests/reanimated/suites.ts`. Their default builders need system Reduce Motion off; only `native layout system reduce motion` checks both states. The route of a case comes from the trace and the samples (`routeOf` in `nativeAnimationObservation.ts`); the `layoutRoute` field of `nativeAnimationRoutes` gives the route of the build (`off`, `configured`, `admitted`).
- The verdict is the line `[runtime-tests] passed: N, failed: M, skipped: K`. A run with no such line has no result.
- A Release run (`--configuration ReleaseRuntimeTests`) runs no Metro and reports by default to port 8082 (`apps/common-app/runtime-tests/ReJest/utils/serverUrl.ts`).
- A write to a JS file that Metro serves reloads a running Debug app, and the run ends with "device disconnected". Do not edit test files during a run. Turn Fast Refresh off in the app before a long run.
- Keep the trace under 1024 events between two takes (`TraceRecorder::Capacity`): a scene with more events loses the oldest.
- A run whose device log has "Unable to find module for" at the app start is not valid (a stale module provider file broke `Modal` cases once). Run `pod install` again.
- Record the active display rate of an Android device with the run (`mActiveRenderFrameRate` in `adb -s <serial> shell dumpsys display`; the `peak_refresh_rate` setting is only the upper limit): frame-time checks and spring leads differ between 60 Hz and 120 Hz.

Correctness:

- A paired native case has a frame-driven twin (`frameDrivenOf` in `nativeLayoutTestKit.tsx`, `play` in `nativeLayoutReferencePlay.tsx`). Apple asserts the twin timeline at common times; Android prints the rows and does not assert the one-frame bound.
- The duration and callback rows have a bound of one 60 Hz frame (`FRAME_MS`). Apple asserts them only when the median frame lead of the frame clock is under half of `FRAME_MS` (`frameLeadMs` in `nativeLayoutTestKit.tsx`); else it prints them (`expectTimesAtCommonTime`).
- A paired read is valid only at instants where the twin had a frame in the last `FRAME_MS`. The retake helper `takeAtFrameDriverFrame` (`nativeLayoutTestKit.tsx`) takes a stalled instant again up to five times, then keeps the last read, so a pair proves nothing about stalled instants.

Performance:

- The repository has no automated budget check. Build with profiling markers (iOS: `IS_REANIMATED_PROFILING` in `RNReanimated.podspec`; Android: the app `ext` property `enableReanimatedProfiling`, read by `safeAppExtGet` in `android/build.gradle.kts`) and record a platform trace. The markers of the native route are `ReanimatedSystraceSection` names, for example `LayoutAnimationsManager::buildLayoutAnimation`, `makeNativeLayoutTracks`, `LayoutAnimationsProxy::startNativePlayback`, `NativeAnimationHost::admit`, `NativeAnimationHost::runAfterMount`, and the `resolve` and `start` sections of each platform.
- Measure Release builds. Debug costs of the easing fit and the spring summary are not budgets.

## 11. Measured costs and open checks

Two Pixel 9a Release sets compare the native layout flag on and off, with twelve counted windows per scene and product. The 60 Hz set measured build `3786befc36`; the 120 Hz set measured `7cdb32172a`, before the pixel-grid and unmounted-view changes. Neither set meets the budgets:

- 60 Hz: energy +0.434 J (95% interval +0.312 to +0.518 J) in the rapid-layout scene with twenty views, and +0.384 J (+0.229 to +0.601 J) in the hundred-view restart scene. The first-write shifts pass the budget upper bound of 6.1 ms (the hundred-view moving X/Y transform refusal: +1.547 ms, -2.359 to +4.413 ms).
- 120 Hz: energy +0.420 J (+0.096 to +0.647 J) in the rapid-layout scene; the hundred-view restart scene passes. The upper interval bounds of the first-write shift are above 6.1 ms for the one-view size refusal (7.456 ms), the hundred-view size refusal (7.644 ms), and the moving X/Y transform refusal (6.558 ms).

At 60 Hz the rapid-layout scene passes the per-view request check: each view starts nineteen native layouts, then the twentieth request uses the frame driver. No host admission follows the last refusal. Each refused size scene has zero builds and conversions. The moving X/Y transform scene has one build per view and zero conversions.

The causes of these costs are not known. An iPhone 14 Release set at 60 Hz (build `0fb38e6951`) breaches two budget rows of the twenty-view layout scene. A repeat in one session breaches one of them on that build and on the older build `cf112511a1`, and passes the other on both. The iOS 120 Hz result needs a physical iPhone at 120 Hz. Do not use this document as a rollout approval.
