# Animation recordings

`recordAnimationUpdates()` reads ShadowTree props by default. Select
`{ nativeSource: 'mountedView' }` to read native opacity and background color.
Mounted recordings reject other properties. `getAnimatedStyle()` always reads the
ShadowTree.

Use this order for frame comparisons:

```ts
await mockAnimationTimer();
const recording = await recordAnimationUpdates({ nativeSource: 'mountedView' });
// Start the animation and wait for the required frames.
await stopRecordingAnimationUpdates();
const { updates, nativeSnapshots } = await recording.getSnapshots(component);
expect(updates).toMatchNativeSnapshots(nativeSnapshots, false, 0);
```

Paired snapshots require the mocked animation timer. They combine operations for
each view in each frame. Stop finishes the current frame and fixes both arrays.
Paired snapshots do not support layout animations.

`getUpdates(component)` returns raw operations. `getAllUpdates()` returns raw
operations for all views in send order. Specify a component when a recording has
more than one view. A direct update with no known tag stays in its own group in a
ShadowTree recording. If any such group exists, all reads that name a component
throw. Use `getAllUpdates()` instead. These updates cannot supply mounted snapshots.

The native snapshot matcher uses an offset of one for raw operations. Pass zero
for paired frame snapshots. Both modes check the last value.

Recorder errors do not stop app updates. A read reports the first recorder error.
Cleanup reports errors that no getter reported. Stop restores all hooks, including after a test fails. Stop a recording before
starting another one.

# Synchronous props

With `IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS` or `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS`
on, or with `USE_ANIMATION_BACKEND` on, opacity and background color can go to the
view and not through the ShadowTree commit. The ShadowTree then gets them when the
animation settles or React commits.
`commitsSynchronousProps()` tells if they go through the commit on this platform.
`getSynchronousProp(prop)` returns the mounted value. When
`commitsSynchronousProps()` is true, it reads both values in one UI worklet.
It returns the ShadowTree value if they match and throws an error with both
values if they differ.
