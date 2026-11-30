# runOnUIAsync

`runOnUIAsync` lets you asynchronously run [workletized](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/about#autoworkletization) functions on the [UI thread](https://docs.swmansion.com/react-native-worklets/docs/1.0/tutorials/concurrency-model#the-react-native-model).
It returns a Promise of the worklet function's return value. The Promise is resolved asynchronously, not immediately after the callback execution.

To compare it with [`scheduleOnUI`](https://docs.swmansion.com/react-native-worklets/docs/1.0/threading/scheduleOnUI) and [`runOnUISync`](https://docs.swmansion.com/react-native-worklets/docs/1.0/threading/runOnUISync), see [Running worklet functions on the UI runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/guides/running-on-the-ui-runtime).

## Reference

```js
import { runOnUIAsync } from 'react-native-worklets';

function compute() {
  'worklet';
  return 1;
}

const pending = runOnUIAsync(compute);
console.log('The RN Runtime continues while the result is pending');
const result = await pending;
console.log(result); // 1
```

Type definitions

```typescript
function runOnUIAsync<Args extends unknown[], ReturnValue>(
  worklet: (...args: Args) => ReturnValue,
  ...args: Args
): Promise<ReturnValue>;
```

### Arguments

#### worklet

A reference to a function you want to execute on the UI thread. Arguments to your function have to be passed after the function i.e. `runOnUIAsync(setValue, 10);`.

## Remarks

* It's a common mistake to execute function inside of `runOnUIAsync` like this: ~~`runOnUIAsync(myWorklet(10))`~~. Here, the correct usage would be `runOnUIAsync(myWorklet, 10)`.

* The callback passed as the argument is automatically [workletized](https://docs.swmansion.com/react-native-worklets/docs/1.0/worklets-plugin/about#autoworkletization) and ready to be run on the [UI thread](https://docs.swmansion.com/react-native-worklets/docs/1.0/tutorials/concurrency-model#the-react-native-model).

## Call table

| RN Runtime | UI Runtime | Worker Runtime |
| ---------- | ---------- | -------------- |
| Supported  | Supported  | Supported      |

## Platform compatibility

| Native    | Web       |
| --------- | --------- |
| Supported | Supported |
