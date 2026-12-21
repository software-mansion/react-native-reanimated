# Troubleshooting

For errors caused by the Bundle Mode setup, see [Bundle Mode troubleshooting](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode/troubleshooting).

### Failed to create a worklet

**Problem:** This usually happens when the Worklets library is not properly installed, e.g. forgetting to include the Worklet Syntax Babel plugin in `babel.config.js`.

**Solution:** See [installation docs](https://docs.swmansion.com/react-native-worklets/docs/unreleased/getting-started/installation) for more information.

### Native part of Worklets doesn't seem to be initialized

**Problem:** This issue happens when the Worklets library fails to initialize its native side from JavaScript.

**Solution:**

1. If you recently installed or upgraded the Worklets library, make sure to rebuild your app.
2. Check if your platform is supported by the Worklets library. Currently we support:
   * Android
   * iOS
   * macOS
   * tvOS
   * visionOS
   * Web
3. If you are using the Worklets library in a brownfield app, make sure to initialize the native library manually.

### Unknown version of Worklet Syntax plugin \{#unknown-version-of-worklets-babel-plugin}

**Problem:** This happens when JavaScript side of the Worklets library fails to get the Worklet Syntax plugin version.

**Solution:** Part of your code might be transpiled with an outdated version of the Worklet Syntax plugin. See [Mismatch between JavaScript code version and Worklets Babel plugin version](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#mismatch-between-javascript-code-version-and-worklets-babel-plugin-version).

### Mismatch between JavaScript code version and Worklets Babel plugin version \{#mismatch-between-javascript-code-version-and-worklets-babel-plugin-version}

**Problem:** This can happen when you use code that was transpiled with an outdated version of the Worklet Syntax plugin.

**Solution:** Try resetting your Metro bundler cache with `npx expo start --clear`, or `npx react-native start --reset-cache` if you use React Native Community CLI, and run the app again.

If this didn't help, you probably have a dependency that contains already transformed worklet functions bundled with an outdated version of the Worklet Syntax plugin. You can find the offending code that was given alongside the error to find that dependency.

### Couldn't determine the version of the native part of Worklets

**Problem:** This happens when the Worklets library fails to determine the version of its native part.

**Solution:** Check if you have rebuilt your app after upgrading `react-native-worklets`. If you use Expo Go, you must use the exact version which is bundled into Expo SDK.

### Mismatch between JavaScript part and native part of Worklets

**Problem:** This happens when the Worklets library has different versions of its JavaScript and native parts.

**Solution:** Check if you have rebuilt your app after upgrading `react-native-worklets`. If you use Expo Go, you must use the exact version which is bundled into Expo SDK.

### C++ side failed to resolve JavaScript code version

See [Couldn't determine the version of the native part of Worklets](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#couldnt-determine-the-version-of-the-native-part-of-worklets) and [Unknown version of Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#unknown-version-of-worklets-babel-plugin).

### Mismatch between C++ code version and JavaScript code version

See [Mismatch between JavaScript part and native part of Worklets](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#mismatch-between-javascript-part-and-native-part-of-worklets) and [Mismatch between JavaScript code version and Worklets Babel plugin version](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#mismatch-between-javascript-code-version-and-worklets-babel-plugin-version).

### TypeError: right operand of 'in' is not an object

**Problem:** Worklets 0.13 and older require [inlineRequires](https://metrobundler.dev/docs/configuration/#gettransformoptions) in Bundle Mode. Expo apps disable `inlineRequires` by default. This breaks the initialization pipeline for the Worklets library.

**Solution:** Upgrade to Worklets 0.14 or newer, which works without `inlineRequires`. On older versions, enable `inlineRequires` in `metro.config.js`. See [issue #9445](https://github.com/software-mansion/react-native-reanimated/issues/9445).

### Cannot read property 'createSerializableString' of undefined

**Problem:** Worklets 0.13 and older require [inlineRequires](https://metrobundler.dev/docs/configuration/#gettransformoptions) in Bundle Mode. Expo apps disable `inlineRequires` by default. This breaks the initialization pipeline for the Worklets library.

**Solution:** Upgrade to Worklets 0.14 or newer, which works without `inlineRequires`. On older versions, enable `inlineRequires` in `metro.config.js`. See [issue #9445](https://github.com/software-mansion/react-native-reanimated/issues/9445).

## Warnings

### Tried to modify key of an object which has been converted to a serializable.

**Problem:** This warning is displayed to inform the user that a shared value should be used or an object used in a worklet function should be accessed more granularly.

#### 1. Not using shared values.

You might get this warning when you do something along the lines of:

```js
const obj = { prop: 1 };

function worklet() {
  'worklet';
  console.log(obj.prop);
}

scheduleOnUI(worklet);
obj.prop = 2; // Warning: Tried to modify key `prop` of an object which has been already passed to a worklet.
scheduleOnUI(worklet);
```

and expect the results to be `1` and `2`. However, the results will be `1` and `1` because `obj` is only copied to UI runtime once. Therefore, in development builds, we make the object immutable and add this warning after copying it to signal that it's not a valid use of Worklets. To fix this, you should use a [Synchronizable](https://docs.swmansion.com/react-native-worklets/docs/unreleased/memory/synchronizable) or a [Shareable](https://docs.swmansion.com/react-native-worklets/docs/unreleased/memory/shareable) instead. For example, with a Synchronizable:

**Solution:**

```diff
-const obj = { prop: 1 };
+const synchronizable = createSynchronizable({ prop: 1 });

 function worklet() {
   'worklet';
-  console.log(obj.prop);
+  console.log(synchronizable.getBlocking().prop);
 }

-scheduleOnUI(worklet);
+runOnUISync(worklet);
-obj.prop = 2; // Warning: Tried to modify key `prop` of an object which has been already passed to a worklet.
+synchronizable.setBlocking({ prop: 2 }); // Everything is fine here.
 scheduleOnUI(worklet);
```

#### 2. Not accessing object properties granularly.

When you access an object property in a worklet function, you might do something like this:

```js
const obj = { propAccessedInWorklet: 1, propNotAccessedInWorklet: 2 };

function worklet() {
  'worklet';
  console.log(obj.propAccessedInWorklet);
}

scheduleOnUI(worklet);
obj.propNotAccessedInWorklet = 3; // Warning: Tried to modify key `prop` of an object which has been already passed to a worklet.
```

The warning is displayed due to the mechanism explained in the previous case. Since we copy the whole object `obj` instead its accessed properties, it's immutable.

**Solution:**

Assign accessed properties to variables beforehand and use those in the worklet function:

```diff
 const obj = { propAccessedInWorklet: 1, propNotAccessedInWorklet: 2 };

+const propAccessedInWorklet = obj.propAccessedInWorklet;
+
 function worklet() {
   'worklet';
-  console.log(obj.propAccessedInWorklet);
+  console.log(propAccessedInWorklet);
 }

 scheduleOnUI(worklet);
-obj.propNotAccessedInWorklet = 3; // Warning: Tried to modify key `prop` of an object which has been already passed to a worklet.
+obj.propNotAccessedInWorklet = 3; // Everything is fine here.
```

## Threading issues

### Tried to synchronously call a Remote Function

**Problem:** This can happen when you try to call a function that is neither a worklet function nor a Host Function on a different Runtime than it was defined on.

```typescript
function callee() {
  console.log('hello');
}
function caller() {
  'worklet';
  callee(); // <- this will throw in `scheduleOnUI`
}
scheduleOnUI(caller);
```

In this example, `callee` cannot be called from a worklet function ran on UI Runtime because there is no corresponding UI function for `callee`.

**Solution:**

1. If you want to synchronously execute this method, mark it as a worklet function using `worklet` directive:

```diff
 function callee() {
+  'worklet';
   console.log("hello");
 }
```

2. If you want to execute this function on the RN Runtime, wrap it using `scheduleOnRN`:

```diff
 function caller() {
   'worklet';
-  callee();
+  scheduleOnRN(callee);
 }
```

Check [this page](https://docs.swmansion.com/react-native-worklets/docs/unreleased/tutorials/concurrency-model#worklet-functions) to learn more about worklet functions.

### Tried to synchronously call a non-worklet function on the UI thread

See [Tried to synchronously call a Remote Function](https://docs.swmansion.com/react-native-worklets/docs/unreleased/guides/troubleshooting#tried-to-synchronously-call-a-remote-function).

### Locally defined function passed to scheduleOnRN

See [this page](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/scheduleOnRN#what-functions-can-be-passed-to-scheduleonrn) to learn more about functions that can be passed to `scheduleOnRN`.
