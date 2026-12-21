# Third-party libraries

Third party libraries have to be on an explicit allow-list to use them in worklet functions.

This is because libraries can come with side-effects that would break a Worklet Runtime. For instance, a library that imports something from React Native can't be used on a Worklet Runtime. This would load a second instance of React Native and break your app.

To add a library to the allow-list, set `importForwarding.moduleNames` in the Worklet Syntax plugin options. It's an array of library names. For instance, if you want to use `my-library` on a Worklet Runtime:

Babel plugin

```javascript
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true,
  importForwarding: { moduleNames: ['my-library'] },
};
```

Oxc plugin

```javascript
/** @type {import('react-native-worklets/plugin-oxc').PluginOptions} */
const workletsPluginOptions = {
  importForwarding: { moduleNames: ['my-library'] },
};

module.exports = {
  // ...
  plugins: [
    ['react-native-worklets/plugin-oxc/babel', workletsPluginOptions],
  ],
};
```

The name has to match the import exactly: `my-library` doesn't cover `my-library/utils`, which needs its own entry. If the library's own worklet functions use relative imports, such as `./utils`, add the library to [`importForwarding.relativePaths`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#importforwardingrelativepaths) too. This works only when the library ships its worklet functions as source with `'worklet'` directives. If it ships them already transformed, your app's plugin doesn't process them, and the library has to set `relativePaths` in its own build.

Then import the library with a named or default import and use it in a worklet function. Namespace imports, such as `import * as lib from 'my-library'`, are not forwarded.

```tsx
import { processData } from 'my-library';
import { createWorkletRuntime, scheduleOnRuntime } from 'react-native-worklets';

const runtime = createWorkletRuntime({ name: 'worker' });

scheduleOnRuntime(runtime, () => {
  'worklet';
  const result = processData();
  console.log(result);
});
```

You can read more about import forwarding in the options of the [Babel plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#importforwarding) and the [Oxc plugin](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/oxc#importforwarding), and on the [import forwarding rationale page](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/importForwarding).

## Reference

Using third-party libraries in Bundle Mode is showcased in [Bundle Mode Showcase App](https://github.com/software-mansion-labs/Bundle-Mode-showcase-app).
