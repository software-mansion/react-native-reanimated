# Understanding closures

## What are closures in worklet functions?

What makes [worklet functions](https://docs.swmansion.com/react-native-worklets/docs/1.0/tutorials/concurrency-model#worklet-functions) special is their **ability to capture variables from their surrounding scope**, similar to regular JavaScript functions. This feature is known as *closures*.

While a closure is [defined as both the function and its lexical environment](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Closures), here we will refer to closures as just the captured variables from the surrounding [scope](https://developer.mozilla.org/en-US/docs/Glossary/Scope).

```tsx
const a = 1;
const b = 2;
const c = 3;

function addAB() {
  'worklet';
  return a + b + c;
  // You can access `a` and `b` and `c` here
  // because they are captured from the surrounding scope.

  // We will refer to `a`, `b`, and `c` as the closure of this worklet.
}
```

However, there are some important differences in how closures work in worklet functions compared to regular JavaScript functions.

## Closure behavior on the same JavaScript Runtime

If you call a worklet function on the same runtime where it's defined (the [React Native Runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/concepts/runtimeKinds#rn-runtime)), its closure gets copies of references to the original variables. This means that reassigning the original variable will not affect the value inside the worklet function.

```tsx
let count = 0;

function logCount() {
  'worklet';
  console.log(count); // Always prints 0, even if `count` changes later.
}

count = 1;
logCount(); // prints 0
```

This works both ways, so if you reassign inside a worklet function, it won't affect the original variable in the surrounding scope.

```tsx
let count = 0;

function increment() {
  'worklet';
  count += 1; // This modifies the copy of `count`, not the original.
}

increment();
console.log(count); // Still prints 0
```

The behavior is slightly different for object (non-primitive) references:

* Reassigning the reference in the surrounding scope does not affect the worklet function's closure.

  ```tsx
  let obj = { value: 0 };

  function logValue() {
    'worklet';
    console.log(obj.value);
  }

  obj = { value: 1 };
  logValue(); // Prints 0
  ```

* Mutating the object inside the worklet function affects the object in the surrounding scope, since they reference the same object.

  ```tsx
  let obj = { value: 0 };

  function mutate() {
    'worklet';
    obj.value += 1;
  }

  mutate();
  console.log(obj.value); // Prints 1
  ```

* Mutating the object in the surrounding scope affects the object inside the worklet function, since they reference the same object.

  ```tsx
  let obj = { value: 0 };

  function logValue() {
    'worklet';
    console.log(obj.value);
  }

  obj.value = 1;
  logValue(); // Prints 1
  ```

## Closure behavior across different JavaScript Runtimes

When a worklet function is executed in a different JavaScript runtime than the Runtime of its origin (a [Worklet Runtime](https://docs.swmansion.com/react-native-worklets/docs/1.0/concepts/runtimeKinds#worklet-runtime)), the closure behavior is different again. **The closure in the worklet function becomes a copy of the variables from the surrounding scope.** Worklets makes the copy when it sends the worklet function to another runtime, or reuses a copy it made earlier for the same value. Later calls can reuse that copy while it's alive, so don't rely on changes to it persisting between calls. This is a necessity due to the fact that different runtimes cannot share references to the same objects, they cannot share memory directly. Changes that the worklet function makes to its copy of a plain value don't reach the original. To share state between runtimes, use one of the [shared memory types](https://docs.swmansion.com/react-native-worklets/docs/1.0/concepts/sharing-memory).

```tsx
let obj = { value: 0 };

function increment() {
  'worklet';
  obj.value += 1;
}

runOnUISync(increment);
console.log(obj.value); // Prints 0
```

## Global scoping

In the previous examples we used `console` inside worklet functions. Where does it come from?

In JavaScript, when you use a variable (an [identifier](https://developer.mozilla.org/en-US/docs/Glossary/Identifier)) which isn't defined in the local [scope](https://developer.mozilla.org/en-US/docs/Glossary/Scope) (i.e. inside the function), the JavaScript engine looks for it in the outer scopes, eventually reaching the [global scope](https://developer.mozilla.org/en-US/docs/Glossary/Global_scope). The key point here is that each Worklet Runtime has its own, distinct global scope. This means that global variables are not shared between different runtimes.

**The accessed `console` object inside a worklet function is different on each Runtime!** It's available on every runtime because each Worklet Runtime defines its own `console` object in its global scope.

When you use a global variable inside a worklet function, and invoke it on a runtime - it will access the global scope of that runtime, not the global scope of the original JavaScript Runtime. If the variable doesn't exist in the target runtime's global scope, it will be `undefined`.

```js
import { runOnUISync } from 'react-native-worklets';

(globalThis.someValue = 42);

function logSomeValue(label) {
  'worklet';
  console.log(label, globalThis.someValue);
}

logSomeValue('RN global:'); // RN global: 42
// The UI Runtime has its own global scope.
runOnUISync(logSomeValue, 'UI global:'); // UI global: undefined
```

Step through the example and watch **Globals** in each runtime. `someValue` appears on RN, while UI has no value for it. The same function reads `42` on RN and `undefined` on UI because it accesses the global scope of the runtime it runs in.

To have access to a (copy of a) global variable inside a worklet function on a different runtime, you must explicitly assign it to the `globalThis` object on the target runtime. This can be done with a local reference in the closure:

```js
import { runOnUISync } from 'react-native-worklets';

(globalThis.someValue = 42);
const localSomeValue = globalThis.someValue;

function assignGlobal() {
  'worklet';
  (globalThis.someValue = localSomeValue);
}

function logSomeValue(label) {
  'worklet';
  console.log(label, globalThis.someValue);
}

runOnUISync(logSomeValue, 'UI global before:'); // undefined
runOnUISync(assignGlobal);
runOnUISync(logSomeValue, 'UI global after:'); // 42
```

Here, `localSomeValue` is captured by `assignGlobal`. UI still reads `undefined` before the assignment. After the assignment, its own **Globals** panel contains `someValue: 42`, and the next read returns `42`. The two runtimes still have separate global scopes.
