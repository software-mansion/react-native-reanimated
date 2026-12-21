# Lazy chunks

Bundle Mode supports using lazy chunks, i.e. when using [`import()`](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/import) or rendering a [`React.lazy`](https://react.dev/reference/react/lazy) component.

When the RN Runtime loads a lazy chunk, it's forwarded to all Worklet Runtimes. New Worklet Runtimes receive lazy chunks that were loaded before they were created.

```tsx
// processData.ts
export function processData() {
  'worklet';
  // ...
}

// App.tsx
const runtime = createWorkletRuntime({ name: 'worker' });

async function runProcessData() {
  const { processData } = await import('./processData');

  scheduleOnRuntime(runtime, () => {
    'worklet';
    processData();
  });
}
```

A Worklet Runtime can also call `import()` itself. Only that Runtime evaluates the chunk. The other Runtimes do not get it.

```tsx
// processData.ts
export function processData() {
  // ...
}

// App.tsx
const runtime = createWorkletRuntime({ name: 'worker' });

scheduleOnRuntime(runtime, async () => {
  'worklet';
  const { processData } = await import('./processData');
  processData();
});
```

Here `processData` doesn't need the `'worklet'` directive, because the whole module is evaluated on the Worklet Runtime.

## Limitations

Lazy chunks exist only when the app loads its bundle from a dev server. Release builds are not affected.

Some Worker Runtimes do not get the new lazy chunks:

* A runtime without a queue ([`queue: null`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#queue)). Worklets don't know how to send the lazy chunk there.
* A runtime without locking ([`enableLocking: false`](https://docs.swmansion.com/react-native-worklets/docs/unreleased/threading/createWorkletRuntime#enablelocking)). Worklets can't send the lazy chunk in a thread-safe way there.

These runtimes evaluate all chunks that the RN Runtime loaded before they were created. If a worklet from a lazy chunk must run on such a runtime, load the chunk with `import()` first, and then create the runtime.
