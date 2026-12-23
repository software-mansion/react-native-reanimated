import {
  createSerializable,
  createWorkletRuntime,
} from 'react-native-worklets';

jest.mock('react-native-worklets/initializers/initializers', () => ({
  init: () => {},
  getMemorySafeCapturableConsole: () => console,
}));

jest.mock('react-native-worklets/WorkletsModule/NativeWorklets', () => {
  const mockSerializable = (value: unknown) => ({
    __serializableRef: true,
    value,
  });
  return {
    WorkletsModule: {
      createSerializableArray: mockSerializable,
      createSerializableArrayBuffer: mockSerializable,
      createSerializableArrayBufferView: mockSerializable,
      createSerializableBigInt: mockSerializable,
      createSerializableBoolean: mockSerializable,
      createSerializableError: mockSerializable,
      createSerializableHostObject: mockSerializable,
      createSerializableImport: mockSerializable,
      createSerializableLEGACY: mockSerializable,
      createSerializableMap: mockSerializable,
      createSerializableNonWorkletFunction: mockSerializable,
      createSerializableNull: mockSerializable,
      createSerializableNumber: mockSerializable,
      createSerializableObject: mockSerializable,
      createSerializableRegExp: mockSerializable,
      createSerializableSet: mockSerializable,
      createSerializableString: mockSerializable,
      createSerializableTurboModuleLike: mockSerializable,
      createSerializableUndefined: mockSerializable,
      createSerializableWorklet: mockSerializable,
      setDynamicFeatureFlag: () => {},
      getStaticFeatureFlag: () => false,
    },
  };
});

class Clazz {}

describe('createSerializable unsupported-type warning', () => {
  const globalWithDev = globalThis as unknown as { __DEV__?: boolean };

  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation();
    globalWithDev.__DEV__ = true;
  });

  afterEach(() => {
    delete globalWithDev.__DEV__;
    jest.restoreAllMocks();
  });

  test('warns without a location for a top-level unsupported value', () => {
    const result = createSerializable(new Clazz());

    expect(result).toHaveProperty('value', undefined);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`.'
    );
  });

  test('includes the property path for a value nested in an object', () => {
    createSerializable({ a: { b: new Clazz() } });

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `["a"]["b"]`.'
    );
  });

  test('includes the index path for a value nested in an array', () => {
    createSerializable([1, [new Clazz()]]);

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `[1][0]`.'
    );
  });

  test('includes the map value path', () => {
    createSerializable(new Map([[0, new Clazz()]]));

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `.values()[0]`.'
    );
  });

  test('includes the map key path', () => {
    createSerializable(new Map([[new Clazz(), 1]]));

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `.keys()[0]`.'
    );
  });

  test('includes the set value path', () => {
    createSerializable(new Set([new Clazz()]));

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `.values()[0]`.'
    );
  });

  test('reconstructs the full path through a Map -> array -> object', () => {
    createSerializable(new Map([[0, [{ someKey: new Clazz() }]]]));

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `.values()[0][0]["someKey"]`.'
    );
  });

  test('keeps the path stack balanced after a thrown error', () => {
    const cyclic: unknown[] = [];
    cyclic.push(cyclic);

    expect(() => createSerializable(cyclic)).toThrow(
      'Trying to convert a cyclic object'
    );

    createSerializable({ onlyKey: new Clazz() });

    expect(console.warn).toHaveBeenCalledWith(
      '[Worklets] Cannot copy value of type `Clazz`. It was located at `["onlyKey"]`.'
    );
  });

  test('does not warn outside dev', () => {
    globalWithDev.__DEV__ = false;

    const result = createSerializable(new Clazz());

    expect(result).toHaveProperty('value', undefined);
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('createSerializable with `__proto__` key', () => {
  const globalWithDev = globalThis as unknown as { __DEV__?: boolean };

  beforeEach(() => {
    globalWithDev.__DEV__ = false;
  });

  afterEach(() => {
    delete globalWithDev.__DEV__;
  });

  test('keeps `__proto__` as an own property of the cloned object', () => {
    const value = JSON.parse('{"a":{"b":{"__proto__":{}}}}');

    const result = createSerializable(value) as unknown as {
      value: { a: { value: { b: { value: Record<string, unknown> } } } };
    };
    const clonedB = result.value.a.value.b.value;

    expect(Object.prototype.hasOwnProperty.call(clonedB, '__proto__')).toBe(
      true
    );
    expect(clonedB.__proto__).toEqual({ __serializableRef: true, value: {} });
  });
});

describe('createWorkletRuntime initializer', () => {
  const globalWithDev = globalThis as unknown as { __DEV__?: boolean };

  beforeEach(() => {
    globalWithDev.__DEV__ = true;
  });

  afterEach(() => {
    delete globalWithDev.__DEV__;
  });

  it.each([false, 0, '', null, { __workletHash: 1 }])(
    'rejects a non-callable initializer (%p)',
    (value) => {
      const initializer = value as unknown as () => void;

      expect(() => createWorkletRuntime({ initializer })).toThrow(
        'The initializer passed to `createWorkletRuntime` is not a worklet.'
      );
    }
  );
});

describe('createSerializable with Hermes bound serialization', () => {
  const globals = globalThis as unknown as {
    __DEV__?: boolean;
    __workletsModuleProxy?: object;
  };
  const proxy = globals.__workletsModuleProxy;
  const serialize = jest.fn(
    (
      value: object,
      _kind: string,
      _persist: boolean,
      delegate: (item: object | symbol) => unknown
    ) => ({
      delegate,
      __serializableRef: true,
      value,
    })
  );

  beforeEach(() => {
    globals.__DEV__ = false;
    globals.__workletsModuleProxy = { createSerializableGraph: serialize };
    serialize.mockClear();
  });

  afterEach(() => {
    delete globals.__DEV__;
    globals.__workletsModuleProxy = proxy;
  });

  test('sends one graph for cyclic data and reuses the cached ref', () => {
    const data: unknown[] = [];
    data.push(new Map([[data, new Set([data])]]));
    const ref = createSerializable(data, true);
    expect(createSerializable(data)).toBe(ref);
    expect(serialize).toHaveBeenCalledTimes(1);
    expect(serialize).toHaveBeenCalledWith(
      data,
      'array',
      true,
      expect.any(Function)
    );
  });

  test('hands the graph to Hermes without enumerating properties first', () => {
    const ownKeys = jest.fn(() => ['x']);
    const read = jest.fn(() => 5);
    const input = new Proxy(
      {
        get x() {
          return read();
        },
      },
      { ownKeys }
    );
    createSerializable(input);
    expect(serialize).toHaveBeenCalledTimes(1);
    expect(ownKeys).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  test('returns references for mapped children only when Hermes requests them', () => {
    const child = { x: 1 };
    const ref = createSerializable(child);
    createSerializable({ child });
    expect(serialize).toHaveBeenCalledTimes(2);
    expect(serialize.mock.calls[1][3](child)).toBe(ref);
  });

  test('keeps data and symbols in one graph', () => {
    const data = { value: 7 };
    const symbol = Symbol('sample');
    createSerializable([data, symbol]);
    const delegate = serialize.mock.calls[0][3];
    expect(delegate(data)).toBeUndefined();
    expect(delegate(symbol)).toHaveProperty('value', 'Symbol(sample)');
    expect(serialize).toHaveBeenCalledTimes(1);
  });
});
