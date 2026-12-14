import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

import { jsVersion } from '../src/debug/jsVersion';
import type { WorkletFunction } from '../src/types';
import type { WorkletsModuleProxy } from '../src/WorkletsModule/workletsModuleProxy';

describe('NativeWorklets initialization', () => {
  const globals = globalThis as unknown as {
    __DEV__?: boolean;
    __workletsModuleProxy?: WorkletsModuleProxy;
    __RUNTIME_KIND?: number;
    _WORKLETS_VERSION_JS?: string;
    _WORKLETS_VERSION_CPP?: string;
    _WORKLETS_BUNDLE_MODE_ENABLED?: boolean;
  };

  let previousDev: boolean | undefined;
  let previousProxy: WorkletsModuleProxy | undefined;
  let previousRuntimeKind: number | undefined;
  let previousJsVersion: string | undefined;
  let previousCppVersion: string | undefined;
  let previousBundleMode: boolean | undefined;

  beforeEach(() => {
    previousDev = globals.__DEV__;
    previousProxy = globals.__workletsModuleProxy;
    previousRuntimeKind = globals.__RUNTIME_KIND;
    previousJsVersion = globals._WORKLETS_VERSION_JS;
    previousCppVersion = globals._WORKLETS_VERSION_CPP;
    previousBundleMode = globals._WORKLETS_BUNDLE_MODE_ENABLED;

    globals.__DEV__ = true;
    delete globals.__workletsModuleProxy;
    delete globals.__RUNTIME_KIND;
    delete globals._WORKLETS_VERSION_JS;
    globals._WORKLETS_VERSION_CPP = jsVersion;
    globals._WORKLETS_BUNDLE_MODE_ENABLED = false;
  });

  afterEach(() => {
    globals.__DEV__ = previousDev;
    globals.__workletsModuleProxy = previousProxy;
    globals.__RUNTIME_KIND = previousRuntimeKind;
    globals._WORKLETS_VERSION_JS = previousJsVersion;
    globals._WORKLETS_VERSION_CPP = previousCppVersion;
    globals._WORKLETS_BUNDLE_MODE_ENABLED = previousBundleMode;
    jest.resetModules();
  });

  test('reports missing worklet transform when NativeWorklets evaluates eagerly', () => {
    const installTurboModule = jest.fn((_bundleModeEnabled: boolean) => {
      globals.__workletsModuleProxy = createMockProxy();
    });
    const start = jest.fn();

    jest.isolateModules(() => {
      jest.doMock('../src/specs', () => ({
        WorkletsTurboModule: {
          installTurboModule,
          start,
        },
      }));
      mockUntransformedUnpackers();

      expect(() => {
        require('../src/WorkletsModule/NativeWorklets');
      }).toThrow('[Worklets] Failed to create a worklet.');
    });

    expect(installTurboModule).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(globals.__workletsModuleProxy).toBeUndefined();
  });

  test('reports missing worklet transform when index evaluates eagerly without the plugin', () => {
    const installTurboModule = jest.fn((_bundleModeEnabled: boolean) => {
      globals.__workletsModuleProxy = createMockProxy();
    });
    const start = jest.fn();

    jest.isolateModules(() => {
      jest.doMock('../src/specs', () => ({
        WorkletsTurboModule: {
          installTurboModule,
          start,
        },
      }));
      mockUntransformedUnpackers();

      expect(() => {
        require('../src/index');
      }).toThrow('[Worklets] Failed to create a worklet.');
    });

    expect(installTurboModule).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expect(globals.__workletsModuleProxy).toBeUndefined();
  });

  test('reports uninitialized native module when WorkletsTurboModule is null', () => {
    jest.isolateModules(() => {
      jest.doMock('../src/specs', () => ({
        WorkletsTurboModule: null,
      }));
      mockUntransformedUnpackers();

      expect(() => {
        require('../src/WorkletsModule/NativeWorklets');
      }).toThrow(
        "[Worklets] Native part of Worklets doesn't seem to be initialized."
      );
    });
  });

  test('loads unpackers and starts native runtime when unpackers are transformed', () => {
    const callOrder: string[] = [];
    const proxy = createMockProxy(() => {
      callOrder.push('loadUnpackersWithCode');
    });
    const installTurboModule = jest.fn((_bundleModeEnabled: boolean) => {
      callOrder.push('installTurboModule');
      globals.__workletsModuleProxy = proxy;
    });
    const start = jest.fn(() => {
      callOrder.push('start');
    });

    jest.isolateModules(() => {
      jest.doMock('../src/specs', () => ({
        WorkletsTurboModule: {
          installTurboModule,
          start,
        },
      }));
      mockTransformedUnpackers();

      const { WorkletsModule } =
        require('../src/WorkletsModule/NativeWorklets') as {
          WorkletsModule: unknown;
        };
      expect(WorkletsModule).toBeDefined();
    });

    expect(installTurboModule).toHaveBeenCalledWith(false);
    expect(proxy.loadUnpackersWithCode).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual([
      'installTurboModule',
      'loadUnpackersWithCode',
      'start',
    ]);
  });

  test('reports uninitialized native module when installTurboModule does not set proxy', () => {
    const installTurboModule = jest.fn((_bundleModeEnabled: boolean) => {});
    const start = jest.fn();

    jest.isolateModules(() => {
      jest.doMock('../src/specs', () => ({
        WorkletsTurboModule: {
          installTurboModule,
          start,
        },
      }));
      mockTransformedUnpackers();

      expect(() => {
        require('../src/WorkletsModule/NativeWorklets');
      }).toThrow(
        "[Worklets] Native part of Worklets doesn't seem to be initialized."
      );
    });

    expect(installTurboModule).toHaveBeenCalledWith(false);
    expect(start).not.toHaveBeenCalled();
  });

  test('skips the unpacker transform pre-check when __DEV__ is false', () => {
    globals.__DEV__ = false;
    const installTurboModule = jest.fn((_bundleModeEnabled: boolean) => {
      globals.__workletsModuleProxy = createMockProxy();
    });
    const start = jest.fn();

    jest.isolateModules(() => {
      jest.doMock('../src/specs', () => ({
        WorkletsTurboModule: {
          installTurboModule,
          start,
        },
      }));
      mockUntransformedUnpackers();

      expect(() => {
        require('../src/WorkletsModule/NativeWorklets');
      }).toThrow(TypeError);
    });

    expect(installTurboModule).toHaveBeenCalledWith(false);
    expect(start).not.toHaveBeenCalled();
  });
});

function createMockProxy(onLoadUnpackers?: () => void): WorkletsModuleProxy {
  return {
    createSerializableNull: jest.fn(() => ({ __serializableRef: true })),
    createSerializableUndefined: jest.fn(() => ({ __serializableRef: true })),
    createSerializableBoolean: jest.fn(() => ({ __serializableRef: true })),
    setDynamicFeatureFlag: jest.fn(),
    loadUnpackersWithCode: jest.fn(() => {
      onLoadUnpackers?.();
    }),
    loadUnpackersWithBytecode: jest.fn(),
  } as unknown as WorkletsModuleProxy;
}

function makeTransformedUnpacker(name: string): WorkletFunction {
  const fn = (() => {}) as unknown as WorkletFunction;
  fn.__workletHash = 1;
  fn.__initData = {
    code: `function ${name}() {}`,
    location: `${name}.ts`,
    sourceMap: '',
  };
  return fn;
}

function mockTransformedUnpackers() {
  jest.doMock('../src/memory/valueUnpacker', () => ({
    installValueUnpacker: makeTransformedUnpacker('installValueUnpacker'),
  }));
  jest.doMock('../src/memory/synchronizableUnpacker', () => ({
    installSynchronizableUnpacker: makeTransformedUnpacker(
      'installSynchronizableUnpacker'
    ),
  }));
  jest.doMock('../src/memory/customSerializableUnpacker', () => ({
    installCustomSerializableUnpacker: makeTransformedUnpacker(
      'installCustomSerializableUnpacker'
    ),
  }));
  jest.doMock('../src/memory/shareableHostUnpacker', () => ({
    installShareableHostUnpacker: makeTransformedUnpacker(
      'installShareableHostUnpacker'
    ),
  }));
  jest.doMock('../src/memory/shareableGuestUnpacker', () => ({
    installShareableGuestUnpacker: makeTransformedUnpacker(
      'installShareableGuestUnpacker'
    ),
  }));
  jest.doMock('../src/memory/remoteFunctionUnpacker', () => ({
    installRemoteFunctionUnpacker: makeTransformedUnpacker(
      'installRemoteFunctionUnpacker'
    ),
  }));
}

function mockUntransformedUnpackers() {
  jest.doMock('../src/memory/valueUnpacker', () => ({
    installValueUnpacker: () => {},
  }));
  jest.doMock('../src/memory/synchronizableUnpacker', () => ({
    installSynchronizableUnpacker: () => {},
  }));
  jest.doMock('../src/memory/customSerializableUnpacker', () => ({
    installCustomSerializableUnpacker: () => {},
  }));
  jest.doMock('../src/memory/shareableHostUnpacker', () => ({
    installShareableHostUnpacker: () => {},
  }));
  jest.doMock('../src/memory/shareableGuestUnpacker', () => ({
    installShareableGuestUnpacker: () => {},
  }));
  jest.doMock('../src/memory/remoteFunctionUnpacker', () => ({
    installRemoteFunctionUnpacker: () => {},
  }));
}
