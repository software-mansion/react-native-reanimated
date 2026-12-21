# Options for Worklet Syntax Babel plugin

Our plugin offers several optional functionalities that you may need to employ advanced APIs:

Type definitions

```typescript
interface PluginOptions {
  bundleMode?: boolean;
  disableInlineStylesWarning?: boolean;
  disableSourceMaps?: boolean;
  disableWorkletClasses?: boolean;
  extraPlugins?: string[];
  extraPresets?: string[];
  getHBCBinary?: () => string;
  globals?: string[];
  hermesBytecode?: boolean;
  omitNativeOnlyData?: boolean;
  relativeSourceLocation?: boolean;
  silenceDangerousPathsWarning?: boolean;
  strictGlobal?: boolean;
  substituteWebPlatformChecks?: boolean;
  importForwarding?: {
    moduleNames?: string[];
    relativePaths?: string[];
  };
}
```

## How to use

Using this is straightforward for Babel plugins; you just need to pass an object containing the options to the plugin in your `babel.config.js` file. Make sure to pass the plugin and its options as a **two-element array**.

Here's an example:

```js {12,17-20}
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true,
  disableInlineStylesWarning: true,
  substituteWebPlatformChecks: true,
}

module.exports = {
  presets: [
    [
      'babel-preset-expo',
      { worklets: false, reanimated: false },
    ],
  ],
  plugins: [
    ...
    [
      'react-native-worklets/plugin',
      workletsPluginOptions
    ],
  ],
};
```

The example uses Expo. `babel-preset-expo` adds the plugin on its own, so turn it off there. In a React Native Community CLI app, keep your existing presets.

## Options

If you are using the Oxc plugin, refer to [Oxc plugin options](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/oxc#options).

### bundleMode

Defaults to `false`.

Enables the [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode).

### disableInlineStylesWarning

Defaults to `false`.

Turning on this option suppresses a helpful warning when you use [inline shared values](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#animations-in-inline-styling) and might unintentionally write:

```tsx
import Animated, {useSharedValue} from 'react-native-reanimated';

function MyView() {
  const width = useSharedValue(100);
  return <Animated.View style={{ width: width.value }} />; // Loss of reactivity when using `width.value` instead of `width`!
}
```

You'll receive a warning about accessing `value` in an inline prop and the potential loss of reactivity that it causes. However, because there's no fail-safe mechanism that checks if the accessed property `value` comes from a Shared Value during Babel transpilation, it might cause problems:

```tsx
import { View } from 'react-native';

interface MyProps {
  taggedWidth: {
    tag: string;
    value: number;
  };
}

function MyView({ taggedWidth }) {
  return <View style={{ width: taggedWidth.value }} />; // This triggers a false warning.
}
```

Enable this option to silence such false warnings.

### disableSourceMaps

Defaults to `false`.

This option turns off the source map generation for worklet functions. Mostly used for testing purposes.

In [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode), it also stops the plugin from adding a source map to each generated worklet module. Stack traces may then show line numbers from the generated module.

### disableWorkletClasses

Defaults to `false`.

Disables [Worklet Classes
support](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/about#deprecated-worklet-classes).
You might need to disable this feature when using [Custom
Serializables](https://docs.swmansion.com/react-native-worklets/docs/unreleased/memory/registerCustomSerializable).

### extraPlugins

Defaults to an empty array.

This is a list of Babel plugins that will be used when transforming worklet functions' code with the Worklet Syntax Babel plugin.

### extraPresets

Defaults to an empty array.

This is a list of Babel presets that will be used when transforming worklet functions' code with the Worklet Syntax Babel plugin.

### getHBCBinary

> CAUTION
>
> Experimental feature.

Defaults to `undefined`.

Returns the absolute path to the Hermes bytecode compiler (`hermesc`) binary.
This option is part of the experimental [`hermesBytecode`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#hermesbytecode)
feature and is required when it is enabled — the plugin invokes this binary to
compile each worklet function.

```js
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  hermesBytecode: true,
  getHBCBinary: () => {
    // Return the absolute path to the `hermesc` binary for the current host machine.
  },
};
```

Example implementation is available [here](https://github.com/software-mansion/react-native-reanimated/blob/7881f20a6778d25055e9127efaae0139562fde40/apps/fabric-example/babel.config.js#L28).

### globals

Defaults to an empty array.

This is a list of identifiers (objects) that will not be copied to the UI thread if a worklet function requires them. For instance:

```tsx
const someReference = 5;
function foo() {
  'worklet';
  return someReference + 1;
}
```

In this example, `someReference` is not accessible on the UI thread. Consequently, we must copy it there, ensuring correct scoping, to keep the worklet function from failing. But, consider this:

```tsx
function bar() {
  'worklet';
  return null;
}
```

Here, the identifier `null` is already accessible on the UI thread. Therefore, we don't need to copy it and use a copied value there. While it might not immediately seem particularly useful to avoid copying the value, consider the following case:

```tsx
function setOnJS() {
  global.something = 'JS THREAD';
}

function setOnUI() {
  'worklet';
  global.something = 'UI THREAD';
}

function readFromJS() {
  console.log(global.something);
}

function readFromUI() {
  'worklet';
  console.log(global.something);
}

function run() {
  setOnJS();
  scheduleOnUI(setOnUI);
  readFromJS();
  scheduleOnUI(readFromUI);
}
```

Without `global` as a blocklisted identifier in this case, you'd only get:

```
JS THREAD
JS THREAD
```

This output occurs because the entire `global` object (!) would be copied to the UI thread for it to be assigned by `setOnUI`. Then, `readOnUI` would again copy the `global` object and read from this copy.

There is a [huge list of identifiers blocklisted by default](https://github.com/software-mansion/react-native-reanimated/blob/main/packages/react-native-worklets/plugin/src/globals.ts).

### hermesBytecode

> CAUTION
>
> Experimental feature.

Defaults to `false`.

Enabled compilation of worklet functions to [Hermes](https://github.com/facebook/hermes) bytecode
ahead of time instead of shipping them as source strings in [Legacy Eval Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode#legacy-eval-mode).
At runtime the Worklet Runtime evaluates the precompiled bytecode directly,
skipping code evaluation overhead costs.

This is a workaround for the [increased memory consumption of `eval` calls
in Hermes](https://github.com/software-mansion/react-native-reanimated/issues/9650).

Enabling it requires the
[`getHBCBinary`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#gethbcbinary) option so the plugin can locate the Hermes compiler.

Bytecode is only emitted for production builds.
This option has no effect in [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode).

### omitNativeOnlyData

Defaults to `false`.

This option comes in handy for Web apps. Because Babel ordinarily doesn't get information about the target platform, it includes worklet data in the bundle that only Native apps find relevant. If you enable this option, your bundle size will be smaller.

### relativeSourceLocation

Defaults to `false`.

This option dictates the passed file location for a worklet function's source map. If you enable this option, the file paths will be relative to `process.cwd` (the current directory where Babel executes). This can be handy for Jest test snapshots to ensure consistent results across machines.

### silenceDangerousPathsWarning

Defaults to `false`.

In Bundle Mode, the plugin prints a warning when an
[`importForwarding.relativePaths`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#importforwardingrelativepaths) entry has only
common folder names, such as `src`, `lib`, `app` or `app/src`. Such a path also
matches folders inside packages in `node_modules`. Set this option to `true` to
hide the warning, for example when you have checked that the path matches only
your code.

### strictGlobal

> NOTE
>
> In [Legacy Eval Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode#legacy-eval-mode), we highly recommend enabling this option.

Defaults to `true` in [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode) and to `false` in Legacy Eval Mode. To turn it off in Bundle Mode, set it to `false` explicitly.

This option changes how global variables are handled inside worklet functions. You can read more about closures and global scoping [here](https://docs.swmansion.com/react-native-worklets/docs/unreleased/concepts/closures#global-scoping).

With this option disabled, accessing global variables inside worklet functions will lead to capturing them from the scheduler scope:

```tsx
global.something = 10;

function setOnUI() {
  'worklet';
  console.log(something); // Captured from scheduler scope, prints 10
}
```

When you enable `strictGlobal`, accessing a global variable inside a worklet function will result in accessing it directly from the global scope of the worklet runtime:

```tsx
global.something = 10;

function setOnUI() {
  'worklet';
  console.log(something); // ReferenceError - not defined in the worklet global scope
}
```

To actually access the global variable from another runtime you must assign it to a local variable and use it in the worklet function:

```tsx
global.something = 10;
const localSomething = global.something;

function setOnUI() {
  'worklet';
  console.log(localSomething); // prints 10
}
```

While it might seem handy to copy everything implicitly, it can lead to unexpected behavior when the captured object shouldn't be copied between runtimes. Compare this to the [globals option](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#globals), which allows you to specify which global variables should not be copied to the worklet runtime at all.

`strictGlobal` takes precedence over the `globals` option. In Bundle Mode, `globals` has an effect only when you set `strictGlobal` to `false`.

### substituteWebPlatformChecks

Defaults to `false`.

This option can also be useful for Web apps. In Reanimated, there are numerous checks to determine the right function implementation for a specific target platform. Enabling this option changes all the checks that identify if the target is a Web app to `true`. This alteration can aid in tree-shaking and contribute to reducing the bundle size.

### importForwarding

Defaults to no forwarding (an empty object).

Configures [import forwarding](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/importForwarding) for Bundle
Mode. See the dedicated page for the full overview.

#### importForwarding.moduleNames

Defaults to an empty array. `react-native-worklets` is always forwarded, in addition to the listed modules.

Modules in this list are forwarded as imports inside worklet functions. Only
named and default imports are forwarded; namespace imports such as
`import * as lib from 'my-library'` are captured from the closure instead.

For example, to use all exports from `my-library` directly on the Worklet
Runtime, add it to the list:

```javascript
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  // ...
  importForwarding: { moduleNames: ['my-library'] },
};
```

At bundle time, when a worklet function imports from `my-library`, the plugin forwards
that import into the worklet body:

Before
After (conceptually)

The module name has to be an exact match. With `my-library` in the list, an
import from `my-library/some-file` isn't forwarded. Add `my-library/some-file`
to the list to forward it too:

Before
After (conceptually)

#### importForwarding.relativePaths

Defaults to an empty array. Relative imports inside `react-native-worklets` are always forwarded, in addition to the listed paths.

List of paths that determine whether a module should forward its **relative**
imports inside worklet functions. If a module's path matches any of the provided paths,
all relative imports inside that module's worklet functions will be forwarded.

Use this when authoring a library that calls helpers via relative imports
inside its own worklet functions:

```javascript title="my-library/index.js"
import { someExport } from './utils';

function foo() {
  'worklet';

  // We want it forwarded.
  someExport();
}
```

Add the library's path to `relativePaths`:

```javascript
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  // ...
  importForwarding: { relativePaths: ['my-library'] },
};
```

At bundle time, the plugin forwards relative imports inside `my-library` into
the worklet body:

Before
After (conceptually)

You can also narrow the path to a subdirectory — e.g. `my-library/src` or
`my-library/src/utils` — to forward imports from only part of the library.

The plugin compares each path with the path of the module as a sequence of whole
path segments (folder names and the file name), which can appear anywhere in the path. For a module inside
`node_modules`, the plugin compares only the part after the last `node_modules`,
which starts with the package name. So `my-library` matches
`node_modules/my-library/index.js`, and `my-library/src` matches
`node_modules/my-library/src/utils.js`.

`moduleNames` won't work here: adding `'./utils'` to it would forward every
`'./utils'` import across the bundle, potentially breaking other libraries
with a file at the same relative path. `relativePaths` scopes forwarding to a
specific package.

> WARNING
>
> A common folder name, such as `src`, also matches every package that has a folder
> with that name. For example, `src` matches `node_modules/react-native-reanimated/src/...`.
> The plugin then forwards the relative imports inside that package. If a forwarded
> import loads code that cannot run on the Worklet Runtime, the app can crash. In
> development builds, the error can be
> `Accessing __fbBatchedBridgeConfig is not allowed on Worklet Runtimes`.
>
> Use a sequence of segments that only your code has, for example
> `@my-scope/my-library/src` or a folder name that is unique to your app. Check that
> the sequence does not also occur in the paths of your dependencies. For example,
> `my-library` also matches `node_modules/other-lib/my-library/index.js`.
>
> In Bundle Mode, the plugin prints a warning when a path has only common folder names. You can
> hide it with [`silenceDangerousPathsWarning`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#silencedangerouspathswarning).
