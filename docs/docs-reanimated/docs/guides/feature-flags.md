---
id: feature-flags
title: Feature flags
sidebar_label: Feature flags
---

# Feature flags

Feature flags allow developers to opt-in for experimental changes or opt-out from recent changes that have already been made default. Feature flags serve as a tool for incremental rollout of new implementation without affecting the general stability of the library, allowing to gather feedback from early adopters. There are two types of feature flags: static and dynamic.

:::info

Feature flags are available since Reanimated 4.

:::

## Summary of available feature flags

| Feature flag name                                                                                   |              Type               | Added in | Removed in |               Default value               |
| --------------------------------------------------------------------------------------------------- | :-----------------------------: | :------: | :--------: | :---------------------------------------: |
| [`DISABLE_COMMIT_PAUSING_MECHANISM`](#disable_commit_pausing_mechanism)                             | [static](#static-feature-flags) |  4.0.0   |  –   |                  `false`                  |
| [`ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS`](#android_synchronously_update_ui_props)                   | [static](#static-feature-flags) |  4.0.0   |  –   |                  `false`                  |
| [`IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS`](#ios_synchronously_update_ui_props)                           | [static](#static-feature-flags) |  4.2.0   |  –   |                  `false`                  |
| [`EXPERIMENTAL_CSS_ANIMATIONS_FOR_SVG_COMPONENTS`](#experimental_css_animations_for_svg_components) | [static](#static-feature-flags) |  4.1.0   |  –   | `true` for 4.4.0+ <br/> `false` otherwise |
| [`USE_SYNCHRONIZABLE_FOR_MUTABLES`](#use_synchronizable_for_mutables)                               | [static](#static-feature-flags) |  4.1.0   | 4.7.0 | `true` for 4.3.0+ <br/> `false` otherwise |
| [`USE_COMMIT_HOOK_ONLY_FOR_REACT_COMMITS`](#use_commit_hook_only_for_react_commits)                 | [static](#static-feature-flags) |  4.2.0   |  –   | `true` for 4.3.0+ <br/> `false` otherwise |
| [`ENABLE_SHARED_ELEMENT_TRANSITIONS`](#enable_shared_element_transitions)                           | [static](#static-feature-flags) |  4.2.0   |  –   | `true` for 4.8.0+ <br/> `false` otherwise |
| [`USE_LEGACY_LAYOUT_ANIMATIONS_PROXY`](#use_legacy_layout_animations_proxy)                         | [static](#static-feature-flags) |  4.7.0   | 4.9.0 |                  `false`                  |
| [`FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS`](#force_react_render_for_settled_animations)           | [static](#static-feature-flags) |  4.2.0   |  –   | `true` for 4.3.0+ <br/> `false` otherwise |
| [`USE_ANIMATION_BACKEND`](#use_animation_backend)                                                   | [static](#static-feature-flags) |  4.4.0   |  –   |                  `false`                  |
| [`IOS_CSS_CORE_ANIMATION`](#ios_css_core_animation-and-android_css_platform_transitions)            | [static](#static-feature-flags) |  4.4.0   |  –   |                  `false`                  |
| [`ANDROID_CSS_PLATFORM_TRANSITIONS`](#ios_css_core_animation-and-android_css_platform_transitions)  | [static](#static-feature-flags) |  4.6.0   |  –   |                  `false`                  |
| [`IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION`](#ios_layout_animations_core_animation)                     | [static](#static-feature-flags) |  4.10.0  |  –   |                  `false`                  |
| [`ANDROID_NATIVE_LAYOUT_ANIMATIONS`](#android_native_layout_animations)                             | [static](#static-feature-flags) |  4.10.0  |  –   |                  `false`                  |
| [`TRACK_SYNCHRONOUS_PROPS_IN_LAYOUT_ANIMATIONS`](#track_synchronous_props_in_layout_animations)                               | [dynamic](#dynamic-feature-flags)|  4.7.0   |  –   | `false`                                   |

:::info

Feature flags available in `react-native-worklets` are listed [on this page](https://docs.swmansion.com/react-native-worklets/docs/guides/feature-flags).

:::

## Description of available feature flags

### `DISABLE_COMMIT_PAUSING_MECHANISM`

When enabled, this feature flag is supposed to eliminate jittering of animated components like sticky header while scrolling. This feature flag is safe to enable only if `preventShadowTreeCommitExhaustion` feature flag from `react-native` (available since React Native 0.81) is also enabled – see instructions below. In all other cases it can lead to unresponsiveness of the app due to the starvation of React commits. For more details, see [PR #7852](https://github.com/software-mansion/react-native-reanimated/pull/7852).

:::note
We no longer recommend setting experimental React Native release level because it also enables other unrelated flags, for instance `fixTextClippingAndroid15useBoundsForWidth`, which supposedly causes incorrect text clipping on Android 15. Instead, you should enable only the `preventShadowTreeCommitExhaustion` feature flag according to the instructions below.
:::

Here's how you can enable `preventShadowTreeCommitExhaustion` feature flag from React Native.

First, please apply the following change in `ReactNativeFeatureFlagsDefaults.h`:

```diff
   bool preventShadowTreeCommitExhaustion() override {
-    return false;
+    return true;
   }
```

It is recommended to make a patch after applying this change to make it persistent using tools like [patch-package](https://www.npmjs.com/package/patch-package), [yarn patch](https://yarnpkg.com/cli/patch) or [pnpm patch](https://pnpm.io/cli/patch).

You also need to build React Native from source in order for this change to take effect.

For Android, please add the following lines in `android/settings.gradle` according to the instructions [here](https://reactnative.dev/contributing/how-to-build-from-source#update-your-project-to-build-from-source):

```gradle
includeBuild('../node_modules/react-native') {
    dependencySubstitution {
        substitute(module("com.facebook.react:react-android")).using(project(":packages:react-native:ReactAndroid"))
        substitute(module("com.facebook.react:react-native")).using(project(":packages:react-native:ReactAndroid"))
        substitute(module("com.facebook.react:hermes-android")).using(project(":packages:react-native:ReactAndroid:hermes-engine"))
        substitute(module("com.facebook.react:hermes-engine")).using(project(":packages:react-native:ReactAndroid:hermes-engine"))
    }
}
```

For iOS, add the following lines in `ios/Podfile` according to the instructions [here](https://reactnative.dev/blog/2026/02/11/react-native-0.84#precompiled-binaries-on-ios-by-default).

```rb
ENV['RCT_USE_PREBUILT_RNCORE'] = '0'
```

:::tip
Flickering/jittering while scrolling will be ultimately fixed by branching mechanism which was introduced in [this PR to React Native](https://github.com/facebook/react-native/pull/54835). Currently it's under testing and should be out in some future release of React Native.
:::

### `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS`

When enabled, non-layout styles will be applied using the `synchronouslyUpdateViewOnUIThread` method (which doesn't involve layout recalculation) instead of the `ShadowTree::commit` method (which requires layout recalculation). In an artificial benchmark, it can lead to up to 4x increase of frames per second. Even though we don't expect such high speedups in the production apps, there should be a visible improvement in the smoothness of some animations.

Currently, the following styles can be updated using the fast path: `opacity`, `elevation`, `zIndex`, `backgroundColor` (excluding `PlatformColor` values, same for all color props), `tintColor`, `placeholderTextColor`, `shadowColor`, `borderColor` (all sides, including `borderBlockColor`, `borderBlockStartColor` and `borderBlockEndColor`), `borderRadius` (all sides), `outlineColor`, `outlineOffset`, `outlineWidth` and `transform` (all transforms). All remaining styles, if present, will be updated via `ShadowTree::commit`.

This feature flag works only on Android and has no effect on iOS. For more details, see the original [PR #7823](https://github.com/software-mansion/react-native-reanimated/pull/7823).

However, there are some unwanted side effects that one needs to take into account and properly compensate for:

1. The changes applied via `synchronouslyUpdateViewOnUIThread` are not respected by the touch gesture system of Fabric renderer which can lead to incorrect behavior, in particular if transforms are applied. For example, `Pressable` from `react-native` inside an `Animated.View` may fire `onPressIn` but silently drops `onPress` when pressed mid- or post-animation. We recommend using `Pressable`, `Touchable` or `GestureDetector` component from `react-native-gesture-handler` (which attaches to the underlying platform view rather than using `ShadowTree` to determine the component present at given point) rather than its original counterpart from `react-native`. This bug is tracked in [issue #10121](https://github.com/software-mansion/react-native-reanimated/issues/10121).

1. Changes applied via `synchronouslyUpdateViewOnUIThread` are not synchronized with changes applied by `ShadowTree::commit` which may lead to minor inconsistencies of animated styles or animated components in a single animation frame.

### `IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS`

When enabled, non-layout styles will be applied using the `[RCTSurfacePresenter schedulerDidSynchronouslyUpdateViewOnUIThread:props:]` method (which doesn't involve layout recalculation) instead of the `ShadowTree::commit` method (which requires layout recalculation), which may result in better performance of animations.

The set of supported styles is the same as for `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS`, with the addition of `shadowOffset`, `shadowOpacity` and `shadowRadius`, which are iOS-only. For more details, see the original [PR #8367](https://github.com/software-mansion/react-native-reanimated/pull/8367).

The limitations and side effects described for `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS` apply here as well.

### `EXPERIMENTAL_CSS_ANIMATIONS_FOR_SVG_COMPONENTS`

When enabled, CSS animations and transitions will also work for a limited set of props of several components from [`react-native-svg`](https://github.com/software-mansion/react-native-svg) library. Currently, `Circle`, `Ellipse`, `Line`, `Path` and `Rect` components are supported.

### `USE_SYNCHRONIZABLE_FOR_MUTABLES`

This feature flag was supposed to speedup shared value reads on the RN runtime by reducing the number of calls to `runOnUISync`. When enabled, mutables (which are the primitives behind shared values) used [Synchronizable](https://docs.swmansion.com/react-native-worklets/docs/memory/synchronizable) state to check if they should sync with the UI Runtime. For more details, see [PR #8080](https://github.com/software-mansion/react-native-reanimated/pull/8080).

The flag was removed in 4.6.0 – mutables now always use Synchronizable state.

### `USE_COMMIT_HOOK_ONLY_FOR_REACT_COMMITS`

This feature flag is supposed to fix performance regressions of animations while scrolling. When enabled, `ReanimatedCommitHook` applies latest animated styles and props only for React commits, which means the logic will be skipped for other commits, including state updates.

### `ENABLE_SHARED_ELEMENT_TRANSITIONS`

When enabled, [Shared Element Transitions](../shared-element-transitions/overview.mdx) are available to use. The flag is enabled by default from Reanimated 4.8.0. To turn the feature off, set this flag to `false` in `reanimated.staticFeatureFlags` in your app's `package.json`.

### `USE_LEGACY_LAYOUT_ANIMATIONS_PROXY`

This flag selected the legacy layout animations proxy in Reanimated 4.7 and 4.8. Reanimated 4.9 removed the legacy proxy and its flag. Remove the flag from `reanimated.staticFeatureFlags` in your app's `package.json` when upgrading.

### `FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS`

This feature flag enables a mechanism that periodically synchronizes animated style updates back to React by triggering a React render for animated components with accumulated animated styles and evicting them from the registry on the C++ side. It is supposed to improve performance by decreasing the number of `ShadowNode` clone operations in `ReanimatedCommitHook` for React commits. When enabled, it also alters the behavior when detaching animated styles from animated components—the animated styles are not reverted to the original styles. If your app depends on that previous behavior, set this flag to `false` in `reanimated.staticFeatureFlags` in your app's `package.json`.

This feature flag conflicts with [`USE_ANIMATION_BACKEND`](#use_animation_backend) and they cannot be enabled simultaneously. The animation backend keeps animated changes in sync with the React tree on its own, so the settled animations synchronization mechanism is unnecessary. Since `FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS` is enabled by default, so if you want to use the animation backend, you need to explicitly disable this flag in your app's `package.json`.

### `USE_ANIMATION_BACKEND`

When enabled, Reanimated will use the React Native's new Animation Backend for applying animated changes. The backend will now be responsible for keeping animation changes in sync with the current React tree. This is meant to help with long-term stability and unlock new performance optimizations.

This flag is experimental and defaults to `false`. It works only when the `useSharedAnimatedBackend` React Native feature flag is on, which is the default in React Native 0.89 and newer. On React Native 0.85.1 to 0.88, React Native's Experimental release level turns it on.

This feature flag conflicts with [`FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS`](#force_react_render_for_settled_animations) and they cannot be enabled simultaneously. Since `FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS` is enabled by default, you need to explicitly disable it in your app's `package.json` when enabling `USE_ANIMATION_BACKEND`:

```json
{
  // ...
  "reanimated": {
    "staticFeatureFlags": {
      "USE_ANIMATION_BACKEND": true,
      "FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS": false
    }
  }
}
```

### `IOS_CSS_CORE_ANIMATION` and `ANDROID_CSS_PLATFORM_TRANSITIONS`

Both flags enable the same feature, running CSS transitions with the platform's own animation API instead of Reanimated's animation loop. The platform then drives every frame, so Reanimated no longer recomputes and commits the transitioned values on each of them. One flag per platform:

- `IOS_CSS_CORE_ANIMATION` enables it on iOS, where a transition runs as a Core Animation animation on the view's layer,
- `ANDROID_CSS_PLATFORM_TRANSITIONS` enables it on Android, where it runs as a `ValueAnimator` writing the animated value directly to the platform view.

Both are experimental and default to `false`. CSS animations always run on the loop, regardless of these flags.

Routing is decided per property, so a single transition may run partly on the platform and partly on the loop. A property is routed only when:

- it is listed in the table below,
- the animated component has no CSS transition callbacks. `onCSSTransitionRun`, `onCSSTransitionStart`, `onCSSTransitionEnd` and `onCSSTransitionCancel` work as usual, but only the animation loop reports them, so a component using any of them keeps all of its properties there,
- on iOS, its timing function is `linear` or a cubic Bezier curve, since `CAMediaTimingFunction` cannot express `steps` or `linear` easing with stops. There is no such limitation on Android, where `TimeInterpolator` carries any curve that CSS transitions support.

#### Properties routed to the platform

Each cell gives the Reanimated version since which the property is routed to the platform; a cross means it runs on the animation loop.

| Property          |       iOS       |     Android      |
| ----------------- | :-------------: | :--------------: |
| `opacity`         |      4.4.0      |      4.6.0       |
| `backgroundColor` |      4.5.0      |      4.7.0       |
| `borderColor`     |      4.5.0      |      4.7.0       |
| `borderRadius`    | 4.5.0 (numeric) | 4.7.0 (numeric)  |
| `shadowColor`     |      4.5.0      | 4.7.0 (API 28+)  |
| `shadowOffset`    |      4.5.0      |        ❌        |
| `shadowOpacity`   |      4.5.0      |        ❌        |
| `shadowRadius`    |      4.5.0      |        ❌        |

Properties that aren't routed keep running on the animation loop, which supports all of them. `borderRadius` is routed only when it is a number, so a percentage value runs on the loop. On Android, `shadowColor` is routed on API 28 (Android 9) and newer; older versions keep it on the loop. `shadowOffset`, `shadowOpacity` and `shadowRadius` are iOS-only styles in React Native.

:::warning
Known limitation on iOS. `backgroundColor`, `borderColor` and `borderRadius` are routed even when React Native draws them on separate layers rather than on the view's own one. The routed animation doesn't reach those layers, so the new value shows up at once instead of animating. React Native keeps the three properties on the view's own layer only when:

- the border has the same color, the same width and the solid style on every side,
- the radius is the same on every corner and circular rather than elliptical,
- the view either has no visible border or clips its children with `overflow: 'hidden'`.

All three share that layer, so this is easiest to hit with a combination of them. A view with a visible border and the default `overflow` doesn't animate its `backgroundColor` either, even though the transition changes nothing about the border. `opacity` and the `shadow*` properties aren't affected, React Native always keeps them on the view's own layer.
:::

When a CSS transition and a native layout animation (see the two flags below) animate the same property of one view, the layout animation shows on screen. The value of the CSS transition goes to the view and shows when the layout animation ends. A CSS transition and a layout animation of two different properties, for example the `backgroundColor` and the position of the view, play together.

On iOS, CSS transitions and layout animations play in the same way with and without [`USE_ANIMATION_BACKEND`](#use_animation_backend), with one exception: when a CSS transition and a layout animation that both run on the loop animate the `opacity` of one view, the screen shows the value of the CSS transition. The Android flags are not tested with `USE_ANIMATION_BACKEND`.

### `IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION`

This flag lets Core Animation play layout, entering, and exiting animations on iOS. React Native first mounts the final state of the view, and Core Animation then plays the animation on the layer of the view. The flag is experimental and defaults to `false`.

Core Animation plays an animation only when it can play the whole animation. Otherwise the whole animation runs on Reanimated's animation loop, as without the flag. No part of one animation plays on Core Animation while another part runs on the loop.

An animation can play with Core Animation when all these conditions are true:

- Its builder animates only `originX`, `originY`, `width`, `height`, `opacity`, and `transform`, and each of them has an initial value. Each initial value has an animation.
- Each animation is a `withTiming`, a `withDelay`, a `withSequence` of timings that each have a duration, or a `withSpring`. A `Keyframe` counts as a sequence. A `withSpring` plays only inside the limits that Reanimated checks: a damping ratio from 0.1 to 3, a natural frequency from about 6.9 to 44.7 rad/s, a duration from 40 ms to about 9.4 s, and limits on the initial velocity and on the rest threshold. An animation with a callback on one of its parts, `withRepeat`, and `withDecay` run on the loop.
- The easing is linear, a Bezier curve, the default easing, or an easing function that Reanimated can fit with cubic curves (for example `Easing.quad`, `Easing.sin`, `Easing.back()`, `Easing.elastic()`, `Easing.bounce`). `Easing.circle` and `Easing.steps()` run on the loop. On a long move, `Easing.exp` or `Easing.bounce` can run on the loop.
- A `transform` has at most 4 operations from `translateX`, `translateY`, `scale`, `scaleX`, `scaleY`, `rotate`, `rotateZ`, `rotateX`, `rotateY`, and a `perspective` that does not change, with no percent values. `skewX`, `skewY`, `matrix`, and `translate` run on the loop. A transform animation plays only on a `View`, a `Text`, or an `Image`.
- A view whose `opacity` the builder animates has no `opacity` filter.
- A change of `width` or `height` happens on a plain `View` with no border, no outline, no shadow, no background image, no transform origin, one corner radius in points that is not more than half of the width or height at any time, and no filter other than `opacity`, and the size does not go below 0 during the animation. On other views a size change runs on the loop. If one of these styles, or a translation in percent, comes in a commit while Core Animation plays the size, the animation continues on the loop. A synchronous prop update does not move it to the loop: a translation in percent, a shadow, an outline, or a corner radius then uses the final size until the animation ends.
- An entering or layout animation ends at the values of the mounted view. An entering view mounts in a window. A view that enters inside a new view of the same commit that is not a plain `View` (for example a `Modal` or a `ScrollView`), plays on the loop. So does a view whose nearest older ancestor, or a new ancestor of the same commit, has `removeClippedSubviews`.
- Each animated property of an exiting animation has a duration above 0, and the exiting animation has no `withSpring`.
- No layout, entering, or exiting animation of the view runs on the loop when the animation starts.
- Reduce motion is off for the animation (its `reduceMotion`, which follows the system setting by default). Otherwise the animation runs on the loop, with reduced motion.

If the platform rejects a start at mount time, the view keeps its final values and the callback gets `false`. This can happen if the view is missing, if its mounted values differ from the expected end values, or if a custom view adds a layer that prevents a size animation.

A view with 20 or more layout requests in the last second uses the animation loop for its layout changes until the rate drops. Entering and exiting animations do not use this rate check. An animation whose parts all have zero duration, with a delay on at least one part, also runs on the loop. An immediate zero-duration animation can still play natively.

To keep a layout animation on the loop, add `.frameDriven()` to its builder or `Keyframe`. A custom animation function cannot have this modifier. `LightSpeed*` and `EntryExitTransition` always run on the loop, as if they had `.frameDriven()`.

Before you use this modifier, update the native Reanimated library and compile your JavaScript with the matching Worklets plugin. An older native library can ignore the modifier. An older plugin can leave an inline `withCallback` function on the React Native runtime.

Some examples of the built-in animations that run on the loop: `FlipIn*` and the rotating exit presets (`PinwheelOut`, `RollOut*`, `RotateOut*`, `ZoomOutRotate`) when they have a delay. Shared element transitions always run on the loop. The start of `FlipIn*` takes about 0.1 ms more of UI thread time for each view, because Reanimated first prepares it for Core Animation.

A later animation of the view (a layout animation, an exit, or a shared transition) gets the values that the earlier animation has at the time of the request as its current values. An initial value that the builder sets stays the start value. A layout animation that starts while Core Animation plays the same property also plays with Core Animation when it does not need the state of the earlier animation. It needs that state when it has a delay, a sequence, or a spring for that property, or when it has the same end value with another duration or easing. Then the whole later animation runs on the loop. A replacement `withTiming` with a duration above 0 that Core Animation plays for a property other than `transform`, and that starts from the value of the earlier animation, first moves linearly to the value that the earlier animation has one or two frames later, at the highest refresh rate of the screen. It can end, and call its callback, up to that much later.

What differs from the loop:

- A value that a style, an animated style, a CSS transition or animation, or a synchronous prop update writes during the animation goes to the view at once (measured for position, opacity, and transform). While Core Animation plays that property, the screen shows the animation; the written value shows when it ends. A new `left` or `top` shows at once. An entering animation ends at a value that a synchronous prop update wrote during it (measured for `opacity`); on the loop it ends at its own end value until a later commit.
- Core Animation plays the declared times. An animation keeps its timing while the UI thread is busy, and a `withSequence` ends, and calls its callback, often one or two frames earlier than on the loop.
- An easing function must be a pure function of its argument. Reanimated keeps the fit of a function and uses it for later animations.
- A builder must return new objects for each animation. Do not use shared counters to order different builders. Reanimated can run a builder during the mount pull, before it runs a queued builder, even when the frame driver then plays the animation.
- After an exiting animation the view leaves about one frame after the callback.
- The view has its final position and size from the first frame, so touches and accessibility use the final bounds while the view moves.

### `ANDROID_NATIVE_LAYOUT_ANIMATIONS`

This flag lets Android play layout, entering, and exiting animations with platform animators. The flag is experimental and defaults to `false`.

The flag works with the default settings of React Native, and also when the app turns on both `enableMountingCoordinatorPullModelAndroid` and `enableAccumulatedUpdatesInRawPropsAndroid`. Do not turn on only one of them.

The conditions of [`IOS_LAYOUT_ANIMATIONS_CORE_ANIMATION`](#ios_layout_animations_core_animation) apply, with these differences. These animations run on the loop on Android, also with the flag:

- a layout change of the width or the height of the view by more than one physical pixel, also when the animation does not animate the size (a change of at most one pixel can play, and the view shows its final size during the animation; a `Text` also shows its final font size at once),
- an animation that moves the view, or that changes its transform, on Android 9 (API level 28) or earlier,
- an animation that moves the view or changes its transform when the transform of the view has a skew,
- an animation that changes the transform when the transform of the view has a transform origin or a translation in percent, or when the final transform makes the view flat (for example a scale of `0`),
- a moving or exiting transform animation that has `rotateX`, `rotateY`, or `perspective`, for example the `Flip*` presets,
- with the default React Native settings and `ENABLE_SHARED_ELEMENT_TRANSITIONS` on, an animation of a view or one of its ancestors if Reanimated registered the view’s `sharedTransitionTag`,
- an entering animation in the first commit of a root view that attaches late.

If reduced motion disables the shared transition, Reanimated does not register its tag. The layout animation can still play natively if its own motion settings and the other conditions permit it.

With the default settings of React Native, a view that enters inside a new `Modal` of the same commit, or inside a new `ScrollView` with no `removeClippedSubviews`, can play with a platform animator.

A transform animation is not limited to a `View`, a `Text`, or an `Image` on Android, an opacity animation can play on a view with an `opacity` filter, and an exiting animation can have a `withSpring`. An animation of a view that leaves the screen plays on to its end. Do not turn on `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS` together with this flag.

A view with an `entering` and a `layout` animation can mount inside a hidden `<Activity>`. If the `<Activity>` shows the view while a platform animator plays the entering animation, the entering animation can continue on the loop. Then the entering callback gets `false`, and the layout callback gets `true`.

When an animation on the loop ends at a translation 0.01 or more away from the style value, the next native layout animation of that transform does not play: the view shows its end at once.

The view has its final position and size from the first frame, so touches and accessibility use the final bounds while the view moves.

#### Known costs of the two layout flags

Reanimated measured these costs on its own test scenes. The 60 Hz and the 120 Hz numbers come from two different builds, so do not compare them with each other. Measure your app before you turn the flags on.

- Energy of frequent restarts: in Pixel 9a Release runs, the energy shift (flag on minus flag off) of 20 views whose layout changes every 100 ms was +0.409 J (95 % interval +0.315 to +0.613 J) at 60 Hz and +0.436 J (+0.323 to +0.556 J) at 120 Hz. 100 views used 0.384 J more (+0.229 to +0.601 J) at 60 Hz and 1.271 J less (-1.412 to -1.106 J) at 120 Hz.
- Energy with rapid layout changes: a scene with 20 views and a layout change in each frame used 0.434 J more (+0.312 to +0.518 J) at 60 Hz and 0.420 J more (+0.096 to +0.647 J) at 120 Hz. In the 60 Hz run, the rate check sent the animations to the loop after 19 native starts per view.
- Refused animations: with the native layout flag on, the first transaction that the UI thread takes after the first loop frame of an animation that stays on the loop can come later. 100 moving transforms about the X and Y axes: +1.547 ms (-2.359 to +4.413 ms) at 60 Hz and +2.897 ms (-0.979 to +6.558 ms) at 120 Hz. In the 60 Hz run, Reanimated called the builders of the transforms but made no native tracks.
- Work in the commit frame: the start of many native layout animations in one commit adds work to the frame of that commit. On a Pixel 9a (Release build, 60 Hz), 100 views added 17.3 to 20.4 ms, more than one frame. The loop also misses that frame.
- Android drawing: with 100 or more animated views, the render thread spends more time in its draw step on the native route, most of it in a wait for a buffer. In the measured scenes the main thread saved more time than that.
- Bundle Mode: when Bundle Mode of `react-native-worklets` is off, Reanimated takes 1.7 to 2.6 times longer to fit an easing function at the start of an animation (Pixel 9a, Release build).

### `TRACK_SYNCHRONOUS_PROPS_IN_LAYOUT_ANIMATIONS`

Keep this flag off unless you see the warning described below.

With `IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS` or `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS` enabled, some props that don't require layout recalculation go straight to the native views and skip the bookkeeping that Shared Element Transitions and Layout Animations start from. A running layout animation always receives those props. An animation that starts later starts with stale values if one of those props was animated before.

A running shared element transition also keeps this bookkeeping current for the view it moves, even when this flag is off. This keeps synchronous prop values when the transition target changes or when the view returns to its parent. A running built-in timed transition does the same for its target and the parents of its target, so it follows their synchronous transforms. This exception does not track props written before the view starts moving, or props written to other views.

When enabled, the synchronous path also updates that bookkeeping for other views. This costs one extra props clone per view in each synchronous update batch. Running layout animations also merge synchronous props into their animation records, so this flag does not control all props clone costs. Enable the flag only for the screens where a later animation starts with stale values, for example with `setDynamicFeatureFlag` in an effect of the screen, and restore the previous value in the cleanup of that effect.

When disabled, a development build logs a warning once per view when a layout animation or a shared element transition starts on a view whose synchronous props are missing from that bookkeeping. A shared element transition also warns when it starts under an ancestor whose synchronous transform is missing from it.

## Static feature flags

Static flags are intended to be resolved during code compilation and cannot be changed during application runtime. To enable a static feature flag, you need to:

1. Add the following lines to `package.json` of your app

```json
{
  // ...
  "reanimated": {
    "staticFeatureFlags": {
      "EXAMPLE_STATIC_FLAG": true
    }
  }
}
```

2. Run `pod install` (iOS only)
2. Rebuild the native app

:::warning
Static feature flags are not supported in environments where Reanimated is prebuilt with the default configuration of flags, like for instance in [Expo Go](https://expo.dev/go) and [RNRepo](https://rnrepo.org/).

- It's not possible to modify static feature flags in Expo Go. Please consider using [Expo Prebuild](https://docs.expo.dev/workflow/continuous-native-generation/) instead.
- If your project uses RNRepo, you need to force building Reanimated and Worklets from source by adding `react-native-reanimated` and `react-native-worklets` to the deny list as described in [RNRepo's documentation](https://github.com/software-mansion/rnrepo/blob/main/TROUBLESHOOTING.md#deny-list-configuration).

:::

To read a static feature flag value in JavaScript, you can use `getStaticFeatureFlag` function.

## Dynamic feature flags

Dynamic flags can be modified during runtime and their values can change at any moment of app lifetime. To enable or disable a dynamic feature flag, you need to call `setDynamicFeatureFlag` function.

```tsx
import { setDynamicFeatureFlag } from 'react-native-reanimated';

setDynamicFeatureFlag('EXAMPLE_DYNAMIC_FLAG', true);
```

To read a dynamic feature flag value in JavaScript, you can use `getDynamicFeatureFlag` function.

## Comparison of static and dynamic feature flags

|                                             | Static feature flags | Dynamic feature flags |
| ------------------------------------------- | :------------------: | :-------------------: |
| Value is known during app build             |          ✅          |          ❌           |
| Value may change during app lifetime        |          ❌          |          ✅           |
| Value change requires app rebuild           |          ✅          |          ❌           |
| Can be changed via public JavaScript API    |          ❌          |          ✅           |
| Can be changed via app's `package.json`     |          ✅          |          ❌           |
| Can be changed when using Expo Go or RNRepo |          ❌          |          ✅           |

## Remarks for contributors

- Feature flags should switch the implementation to the new experimental behavior only when enabled.
- Initially, the default value should be false, allowing users to opt-in for the experimental behavior when desired.
- When the experimental behavior is considered stable, the default value should be set to true, while still allowing users to opt-out if needed.
- After some period, the feature flag which is enabled by default should be removed from the codebase.
- Both static and dynamic feature flags should follow upper snake case, i.e. `EXAMPLE_FEATURE_FLAG`.
- The name of the feature flag should not contain the expression `FEATURE_FLAG` itself.
- It is recommended to explicitly use `ENABLE_` or `DISABLE_` prefix for feature flags that enable or disable certain parts of the code for the sake of clarity.
