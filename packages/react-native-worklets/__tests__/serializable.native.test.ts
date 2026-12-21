import {
  createSerializable,
  createWorkletRuntime,
  RuntimeKind,
} from 'react-native-worklets';
import { WorkletsModule } from 'react-native-worklets/WorkletsModule/NativeWorklets';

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
      createSerializableInitializer: mockSerializable,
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

describe('createSerializable initializer objects', () => {
  const globals = globalThis as unknown as {
    __DEV__?: boolean;
    __RUNTIME_KIND?: RuntimeKind;
  };
  const runtimeKind = globals.__RUNTIME_KIND;

  beforeEach(() => {
    globals.__DEV__ = true;
    globals.__RUNTIME_KIND = RuntimeKind.ReactNative;
  });

  afterEach(() => {
    delete globals.__DEV__;
    globals.__RUNTIME_KIND = runtimeKind;
    jest.restoreAllMocks();
  });

  it.each([true, false])(
    'uses the captured initializer property (callable first: %p)',
    (callableFirst) => {
      const createInitializer = jest.spyOn(
        WorkletsModule,
        'createSerializableInitializer'
      );
      const initializer = () => 42;
      const getInitializer = jest
        .fn()
        .mockReturnValueOnce(callableFirst ? initializer : 1)
        .mockReturnValue(callableFirst ? 1 : initializer);

      const source = {
        get __init() {
          return getInitializer() as number | (() => number);
        },
      };
      const result = createSerializable(source);

      expect(getInitializer).toHaveBeenCalledTimes(1);
      if (callableFirst) {
        expect(createInitializer).toHaveBeenCalledWith({
          __init: { __serializableRef: true, value: initializer },
        });
      } else {
        expect(createInitializer).not.toHaveBeenCalled();
        expect(result).toHaveProperty('value.__init.value', 1);
        expect(source.__init).toBe(1);
        expect(getInitializer).toHaveBeenCalledTimes(1);
      }
    }
  );

  it('uses the context factory without reading unrelated getters', () => {
    const createInitializer = jest.spyOn(
      WorkletsModule,
      'createSerializableInitializer'
    );
    const source = {
      __init: 0,
      __workletContextObjectFactory: () => ({}),
      get unrelated() {
        throw new Error('Unrelated getter read');
      },
    };

    createSerializable(source);

    expect(createInitializer).toHaveBeenCalledTimes(1);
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
