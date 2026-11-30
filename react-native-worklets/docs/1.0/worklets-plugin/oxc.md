# Oxc plugin options

> NOTE
>
> The Oxc plugin is a Rust port of the Babel implementation of the [Worklet Syntax plugin](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/about), built on top of [Oxc](https://oxc.rs/). It's an opt-in alternative to the Babel plugin, which remains the default for the time being.

Type definitions

```typescript
interface PluginOptions {
  importForwarding?: {
    moduleNames?: string[];
    relativePaths?: string[];
  };
  silenceDangerousPathsWarning?: boolean;
}
```

## Setup

For setup instructions, refer to the [Bundle Mode setup](https://docs.swmansion.com/react-native-worklets/docs/1.0/bundleMode/setup?worklets-plugin=oxc#configure-worklets-plugin) with the Oxc plugin selected in the tabs.

## How to use

Pass an object with the options to the plugin in your `babel.config.js` file. Pass the plugin and its options as a **two-element array**:

```js {8-11}
/** @type {import('react-native-worklets/plugin-oxc').PluginOptions} */
const workletsPluginOptions = {
  importForwarding: {
    moduleNames: ['my-library'],
  },
};

module.exports = {
  ...
  plugins: [
    ...
    [
      'react-native-worklets/plugin-oxc/babel',
      workletsPluginOptions,
    ],
  ],
};
```

## Options

### importForwarding

Defaults to no forwarding (an empty object).

Configures [import forwarding](https://docs.swmansion.com/react-native-worklets/docs/1.0/bundleMode/importForwarding). It works the same way as the [`importForwarding`](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/plugin-options#importforwarding) option of the Babel plugin.

#### importForwarding.moduleNames

Defaults to an empty array.

Modules in this list are forwarded as imports inside worklet functions. The
module name has to be an exact match: with `my-library` in the list, imports from
`my-library/some-file` aren't forwarded. Only named and default
imports are forwarded; namespace imports such as
`import * as lib from 'my-library'` are captured from the closure instead. See
[`importForwarding.moduleNames`](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/plugin-options#importforwardingmodulenames) of
the Babel plugin.

The Oxc plugin always forwards `react-native-worklets` and `react-native/Libraries/Core/setUpXHR`. The names in this list are added to them.

#### importForwarding.relativePaths

Defaults to an empty array.

List of paths that determine whether a module forwards its **relative** imports inside worklet functions. If the path of a module matches any of the paths, all relative imports inside the worklet functions of that module are forwarded. See [`importForwarding.relativePaths`](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/plugin-options#importforwardingrelativepaths) of the Babel plugin.

The Oxc plugin always does this for modules of `react-native-worklets`. The paths in this list are added to it.

A common folder name, such as `src`, also matches packages in `node_modules` that have a folder with that name. See the [warning on the Babel plugin page](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/plugin-options#importforwardingrelativepaths).

### silenceDangerousPathsWarning

Defaults to `false`.

Hides the warning that the plugin prints when an `importForwarding.relativePaths` entry has only common folder names, such as `src`. It works the same way as [`silenceDangerousPathsWarning`](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/plugin-options#silencedangerouspathswarning) of the Babel plugin.

## Notes

Being a port, the Oxc plugin might not cover every edge case that the Babel plugin does. If you find a difference in behavior, please let us know on [GitHub](https://github.com/software-mansion/react-native-reanimated/issues).
