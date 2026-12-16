import {
  afterEach,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from '@jest/globals';

import { jsVersion } from '../src/debug/jsVersion';
import type { WorkletsModuleProxy } from '../src/WorkletsModule/workletsModuleProxy';

const NOT_INITIALIZED =
  "[Worklets] Native part of Worklets doesn't seem to be initialized.";

describe('NativeWorklets initialization', () => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const touchedGlobals = [
    '__DEV__',
    '__workletsModuleProxy',
    '__RUNTIME_KIND',
    '__WORKLETS_VERSION_JS',
    '_WORKLETS_VERSION_JS',
    '__WORKLETS_VERSION_CPP',
    '_WORKLETS_VERSION_CPP',
  ];
  let previous: Record<string, unknown>;

  beforeEach(() => {
    previous = Object.fromEntries(
      touchedGlobals.map((name) => [name, globals[name]])
    );
    globals.__DEV__ = true;
    delete globals.__workletsModuleProxy;
    delete globals.__RUNTIME_KIND;
    globals.__WORKLETS_VERSION_CPP = jsVersion;
    globals._WORKLETS_VERSION_CPP = jsVersion;
  });

  afterEach(() => {
    Object.assign(globals, previous);
    jest.resetModules();
  });

  test('reports uninitialized native module when WorkletsTurboModule is null', () => {
    expect(() => loadNativeWorklets(null)).toThrow(NOT_INITIALIZED);
  });

  test('starts the native runtime after the native module installs its proxy', () => {
    const installTurboModule = jest.fn(() => {
      globals.__workletsModuleProxy = createMockProxy();
    });
    const start = jest.fn(() => {
      expect(globals.__workletsModuleProxy).toBeDefined();
    });

    expect(loadNativeWorklets({ installTurboModule, start })).toBeDefined();
    expect(installTurboModule).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(1);
  });

  test('does not start the native runtime when the native module installs no proxy', () => {
    const installTurboModule = jest.fn();
    const start = jest.fn();

    expect(() => loadNativeWorklets({ installTurboModule, start })).toThrow(
      NOT_INITIALIZED
    );
    expect(installTurboModule).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });
});

function loadNativeWorklets(
  WorkletsTurboModule: { installTurboModule: unknown; start: unknown } | null
): unknown {
  let loaded: unknown;
  jest.isolateModules(() => {
    jest.doMock('../src/specs', () => ({ WorkletsTurboModule }));
    loaded = (
      require('../src/WorkletsModule/NativeWorklets') as {
        WorkletsModule: unknown;
      }
    ).WorkletsModule;
  });
  return loaded;
}

function createMockProxy(): WorkletsModuleProxy {
  return {
    createSerializableNull: jest.fn(() => ({ __serializableRef: true })),
    createSerializableUndefined: jest.fn(() => ({ __serializableRef: true })),
    createSerializableBoolean: jest.fn(() => ({ __serializableRef: true })),
    setDynamicFeatureFlag: jest.fn(),
  } as unknown as WorkletsModuleProxy;
}
