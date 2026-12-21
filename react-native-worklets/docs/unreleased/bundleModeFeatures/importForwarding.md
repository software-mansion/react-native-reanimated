# Import forwarding

Import forwarding is a feature of Bundle Mode that lets you use third-party
libraries inside worklet functions without adding boilerplate code.

To understand the motivation behind this feature, let's look at the ambiguity
of using imports inside worklet functions.

## Motivation

Say you have the following code:

```javascript
import { foo } from 'my-library';
import { scheduleOnUI } from 'react-native-worklets';

function worklet() {
  'worklet';
  foo();
}

scheduleOnUI(worklet);
```

Your intent is clearly to invoke `foo` from `my-library` inside the worklet function —
there shouldn't be any ambiguity. But consider another example.

Say `my-library` is a library that provides a counter:

```javascript title="my-library/index.js"
let value = 0;

export function incrementValue() {
  value++;
}

export function getValue() {
  return value;
}
```

And then you use it like this:

```javascript
import { incrementValue, getValue } from 'my-library';
import { scheduleOnUI } from 'react-native-worklets';

incrementValue();

function worklet() {
  'worklet';
  const value = getValue();
  console.log(value);
}

scheduleOnUI(worklet); // does it log 0 or 1?
```

Different JavaScript Runtimes don't share any state, so the invocation of
`incrementValue` on the RN Runtime didn't affect the `value` variable on the
Worklet Runtime.

So what's the intent behind the `getValue` invocation inside the worklet function here?
Did the author want to print the state of the RN Runtime or the Worklet Runtime?
Both interpretations are valid, but during static analysis of the code — which
the Worklet Syntax plugin does — it's impossible to tell which one is correct.

## Disambiguating manually

You can write the same code explicitly, without ambiguity.

### Printing RN Runtime state

```javascript
import { incrementValue, getValue } from 'my-library';
import { scheduleOnUI } from 'react-native-worklets';

incrementValue();
const value = getValue();

function worklet() {
  'worklet';
  console.log(value);
}

scheduleOnUI(worklet); // logs 1
```

Here you explicitly assigned the result of `getValue` to a variable and passed
that variable as a closure of the worklet function. It's clear that you wanted to print
the state of the RN Runtime.

### Printing Worklet Runtime state

```javascript
import { incrementValue } from 'my-library';
import { scheduleOnUI } from 'react-native-worklets';

incrementValue();

function worklet() {
  'worklet';
  const { getValue } = require('my-library');
  const value = getValue();
  console.log(value);
}

scheduleOnUI(worklet); // logs 0
```

You used `require` to import `getValue` inside the worklet function. There's no doubt
that you wanted to print the state of the Worklet Runtime.

### The cost of explicit disambiguation

Writing your code exactly as in the previous example requires you to
re-specify all the imports in each worklet function, which adds a lot of boilerplate:

```javascript
function incrementOnce() {
  'worklet';
  const { getValue, incrementValue } = require('my-library');
  incrementValue();
  const value = getValue();
  console.log(value);
}

function incrementTwice() {
  'worklet';
  const { getValue, incrementValue } = require('my-library');
  incrementValue();
  incrementValue();
  const value = getValue();
  console.log(value);
}

// etc...
```

## Using import forwarding

Import forwarding lets you state which imports used inside worklet functions should be
forwarded into the worklet body automatically, so you can drop that boilerplate.

You can configure it via the
[`importForwarding`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/worklets-plugin/plugin-options#importforwarding)
option of the Worklet Syntax Babel plugin.

### Dropping boilerplate

You can rewrite the code from the [Printing Worklet Runtime
state](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleModeFeatures/importForwarding#printing-worklet-runtime-state) example without boilerplate. First,
configure the Worklet Syntax Babel plugin:

```javascript
/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  // ...
  importForwarding: { moduleNames: ['my-library'] },
};
```

Then rewrite the code like this:

```javascript
import { incrementValue, getValue } from 'my-library';
import { scheduleOnUI } from 'react-native-worklets';

incrementValue();

function worklet() {
  'worklet';
  const value = getValue();
  console.log(value);
}

scheduleOnUI(worklet); // logs 0
```

This works because you explicitly stated all imports from `my-library` should
be forwarded into worklet functions — the Worklet Runtime gets its own copy of `my-library`'s
state.

### Explicit closure capture

What if you wanted to print the state of both the RN Runtime and the Worklet
Runtime? The same closure pattern still works:

```javascript
import { incrementValue, getValue } from 'my-library';
import { scheduleOnUI } from 'react-native-worklets';

incrementValue();

const value = getValue();

function printRN() {
  'worklet';
  console.log(value);
}

function printWorklet() {
  'worklet';
  const value = getValue();
  console.log(value);
}

scheduleOnUI(printRN); // logs 1
scheduleOnUI(printWorklet); // logs 0
```

To learn more about closures, see [this section](https://docs.swmansion.com/react-native-worklets/docs/unreleased/concepts/closures)
of the Worklets documentation.
