# createSerializable\[Type]

Typed versions of [createSerializable](https://docs.swmansion.com/react-native-worklets/docs/unreleased/memory/createSerializable). Each one accepts one type of value. In development builds, it throws if it gets anything else.

```typescript
import { createSerializableMap, scheduleOnUI } from 'react-native-worklets';

const serializableMap = createSerializableMap(new Map([['answer', 42]]));

scheduleOnUI(() => {
  'worklet';
  const map = serializableMap as unknown as Map<string, number>;
  console.log(map.get('answer')); // 42
});
```

The worklet function receives the `Map` itself, but TypeScript still sees the `SerializableRef` type, so the example type asserts it.

| Function                            | Accepts                                                                                                                                                                                                     |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createSerializableString`          | `string`                                                                                                                                                                                                    |
| `createSerializableNumber`          | `number`                                                                                                                                                                                                    |
| `createSerializableBoolean`         | `boolean`                                                                                                                                                                                                   |
| `createSerializableBigInt`          | `bigint`                                                                                                                                                                                                    |
| `createSerializableNull`            | `null`                                                                                                                                                                                                      |
| `createSerializableUndefined`       | `undefined`                                                                                                                                                                                                 |
| `createSerializableArray`           | `Array`                                                                                                                                                                                                     |
| `createSerializableObject`          | Plain object                                                                                                                                                                                                |
| `createSerializableMap`             | `Map`                                                                                                                                                                                                       |
| `createSerializableSet`             | `Set`                                                                                                                                                                                                       |
| `createSerializableError`           | `Error`                                                                                                                                                                                                     |
| `createSerializableRegExp`          | `RegExp`                                                                                                                                                                                                    |
| `createSerializableArrayBuffer`     | `ArrayBuffer`                                                                                                                                                                                               |
| `createSerializableArrayBufferView` | Typed array, for example `Uint8Array`, or `DataView`                                                                                                                                                        |
| `createSerializableWorklet`         | [Worklet](https://docs.swmansion.com/react-native-worklets/docs/unreleased/tutorials/concurrency-model#worklet-functions)                                                                                   |
| `createSerializableRemoteFunction`  | Function that is not a worklet. In the [Bundle Mode](https://docs.swmansion.com/react-native-worklets/docs/unreleased/bundleMode) it can be a function from any runtime, otherwise only from the RN Runtime |
| `createSerializableHostObject`      | JSI host object                                                                                                                                                                                             |

## Remarks

* Elements of arrays, objects, maps and sets are converted with `createSerializable`.
* On the Web these functions return the value unchanged.
