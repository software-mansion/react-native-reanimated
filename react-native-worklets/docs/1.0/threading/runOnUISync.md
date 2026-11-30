# runOnUISync

`runOnUISync` lets you run a [workletized](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/about#autoworkletization) function synchronously on the [UI Runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/concepts/runtimeKinds#ui-runtime).

To compare it with [`scheduleOnUI`](https://docs.swmansion.com/react-native-worklets/docs/1.0/threading/scheduleOnUI) and [`runOnUIAsync`](https://docs.swmansion.com/react-native-worklets/docs/1.0/threading/runOnUIAsync), see [Running worklet functions on the UI runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/guides/running-on-the-ui-runtime).

## Reference

```js
import { runOnUISync } from 'react-native-worklets';

function myFunction(num) {
  'worklet';
  return num + 1;
}

const result = runOnUISync(myFunction, 0);
console.log(result); // 1
```

Type definitions

```typescript
function runOnUISync<Args extends unknown[], ReturnValue>(
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): ReturnValue;
```

### Arguments

#### worklet

A function you want to execute on the [UI Runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/concepts/runtimeKinds#ui-runtime).

#### args

Arguments to pass to the function.

### Returns

`runOnUISync` returns the return value of the function passed as the first argument. It can only return values that can be converted to a [Serializable](https://docs.swmansion.com/react-native-worklets/docs/1.0/memory/serializable).

## Remarks

* The callback passed as the argument is automatically [workletized](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/about#autoworkletization) and ready to be run on the [UI Runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/concepts/runtimeKinds#ui-runtime).

## Call table

| RN Runtime | UI Runtime | Worker Runtime |
| ---------- | ---------- | -------------- |
| Supported  | Supported  | Supported      |

## Platform compatibility

| Native    | Web           |
| --------- | ------------- |
| Supported | Not supported |
