# scheduleOnUI

`scheduleOnUI` lets you schedule a function to be executed on the [UI Runtime](https://docs.swmansion.com/react-native-worklets/docs/0.14/concepts/runtimeKinds#ui-runtime). The callback executes asynchronously and doesn't return a value.

To compare it with [`runOnUIAsync`](https://docs.swmansion.com/react-native-worklets/docs/0.14/threading/runOnUIAsync) and [`runOnUISync`](https://docs.swmansion.com/react-native-worklets/docs/0.14/threading/runOnUISync), see [Running worklet functions on the UI runtime](https://docs.swmansion.com/react-native-worklets/docs/0.14/guides/running-on-the-ui-runtime).

## Reference

```js
import { scheduleOnUI } from 'react-native-worklets';

function myFunction() {
  'worklet';
  console.log('Hello from the UI Runtime!');
}

scheduleOnUI(myFunction);
console.log('The RN Runtime continues');
```

Type definitions

```typescript
function scheduleOnUI<Args extends unknown[], ReturnValue>(
  fun: (...args: Args) => ReturnValue,
  ...args: Args
): void;
```

### Arguments

#### fun

A reference to a function you want to schedule on the [UI Runtime](https://docs.swmansion.com/react-native-worklets/docs/0.14/concepts/runtimeKinds#ui-runtime).

#### args

Arguments to pass to the function.

## Remarks

* The callback passed as the argument is automatically [workletized](https://docs.swmansion.com/react-native-worklets/docs/0.14/worklets-plugin/about#autoworkletization) and ready to be run on the [UI Runtime](https://docs.swmansion.com/react-native-worklets/docs/0.14/concepts/runtimeKinds#ui-runtime).

* On the Web, `scheduleOnUI` schedules work to run on the next animation frame using `requestAnimationFrame`.

## Call table

| Mode             | RN Runtime | UI Runtime    | Worker Runtime |
| ---------------- | ---------- | ------------- | -------------- |
| Bundle Mode      | Supported  | Supported     | Supported      |
| Legacy Eval Mode | Supported  | Not supported | Not supported  |

## Platform compatibility

| Native    | Web       |
| --------- | --------- |
| Supported | Supported |
