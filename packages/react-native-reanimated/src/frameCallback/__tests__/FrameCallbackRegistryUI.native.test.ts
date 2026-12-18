'use strict';

import { prepareUIRegistry } from '../FrameCallbackRegistryUI.native';

describe('FrameCallbackRegistryUI (native)', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    prepareUIRegistry();
    frames = [];
    jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation((callback) => frames.push(callback));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('runs a callback only once per frame when it restarts itself', () => {
    const registry = global._frameCallbackRegistry;
    const callback = jest.fn().mockImplementationOnce(() => {
      registry.manageStateFrameCallback(1, false);
      registry.manageStateFrameCallback(1, true);
    });
    registry.registerFrameCallback(callback, 1);
    registry.manageStateFrameCallback(1, true);

    frames.shift()!(100);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(1);
    frames.shift()!(116);
    expect(callback).toHaveBeenCalledTimes(2);
  });

  test('skips callbacks removed earlier in the frame', () => {
    const registry = global._frameCallbackRegistry;
    const later = jest.fn();
    registry.registerFrameCallback(
      () => registry.unregisterFrameCallback(2),
      1
    );
    registry.registerFrameCallback(later, 2);
    registry.manageStateFrameCallback(1, true);
    registry.manageStateFrameCallback(2, true);

    frames.shift()!(100);
    expect(later).not.toHaveBeenCalled();
  });

  test('unregistering an unknown callback is a no-op', () => {
    expect(() => {
      global._frameCallbackRegistry.unregisterFrameCallback(42);
    }).not.toThrow();
  });

  test('deactivating an unknown callback is a no-op', () => {
    expect(() => {
      global._frameCallbackRegistry.manageStateFrameCallback(42, false);
    }).not.toThrow();
  });

  test('activating an unknown callback is a no-op', () => {
    global._frameCallbackRegistry.manageStateFrameCallback(42, true);

    expect(global._frameCallbackRegistry.activeFrameCallbacks.has(42)).toBe(
      false
    );
  });
});
