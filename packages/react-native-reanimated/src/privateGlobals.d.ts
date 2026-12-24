'use strict';

// This file works by accident - currently Builder Bob doesn't move `.d.ts` files to output types.
// If it ever breaks, we should address it so we'd not pollute the user's global namespace.

import type { LoggerConfigInternal } from './common';
import type {
  LayoutAnimationsManager,
  MapperRegistry,
  MeasuredDimensions,
  ShadowNodeWrapper,
} from './commonTypes';
import type { PropUpdates } from './createAnimatedComponent/commonTypes';
import type { FrameCallbackRegistryUI } from './frameCallback/commonTypes';
import type { ReanimatedModuleProxy } from './ReanimatedModule';
import type { RNScreensTurboModuleType } from './screenTransition/commonTypes';
import type { SensorContainer } from './SensorContainer';
import type { UpdatePropsManager } from './UpdateProps';

// Only Debug builds and builds with `REANIMATED_RUNTIME_TEST_HOOKS` register these methods.
type ReanimatedModuleProxyTestHooks = {
  takeNativeAnimationTrace?: (callback: (events: unknown[]) => void) => void;
  sampleNativeAnimationTarget?: (
    tag: number,
    targetName: string,
    callback: (sample: unknown) => void
  ) => void;
  nativeAnimationRoutes?: () => Record<string, unknown>;
  nativeAnimationContainerSizes?: (
    callback: (sizes: Record<string, number> | undefined) => void
  ) => void;
};

declare global {
  var __DISALLOW_WORKLETS_IMPORT: boolean | undefined;
  var _REANIMATED_IS_REDUCED_MOTION: boolean | undefined;
  var _REANIMATED_VERSION_CPP: string | undefined;
  var _REANIMATED_VERSION_JS: string | undefined;
  var __reanimatedModuleProxy:
    | (ReanimatedModuleProxy & ReanimatedModuleProxyTestHooks)
    | undefined;
  var _log: (value: unknown) => void;
  var _startProfiling: (meanHzFreq?: number) => void;
  var _stopProfiling: () => string;
  var _beginSection: (name: string) => void;
  var _endSection: () => void;
  var _notifyAboutProgress: (
    tag: number,
    value: Record<string, unknown>
  ) => void;
  var _registriesLeakCheck: () => string;
  var _notifyAboutEnd: (tag: number, removeView: boolean) => void;
  var _setGestureState: (handlerTag: number, newState: number) => void;
  var _tagToJSPropNamesMapping: Record<number, Record<string, boolean>>;
  var _updateProps:
    | ((
        operations: {
          shadowNodeWrapper: ShadowNodeWrapper;

          updates: PropUpdates;
          isAnimatedProps: boolean;
        }[]
      ) => void)
    | undefined;
  var _measure:
    | ((shadowNodeWrapper: ShadowNodeWrapper | null) => MeasuredDimensions)
    | undefined;
  var _dispatchCommand:
    | ((
        shadowNodeWrapper: ShadowNodeWrapper,
        commandName: string,
        args: Array<unknown>
      ) => void)
    | undefined;
  var _frameCallbackRegistry: FrameCallbackRegistryUI;
  var console: Console;
  var __reanimatedLoggerConfig: LoggerConfigInternal | undefined;
  var __mapperRegistry: MapperRegistry;
  var __sensorContainer: SensorContainer;
  var LayoutAnimationsManager: LayoutAnimationsManager;
  var UpdatePropsManager: UpdatePropsManager;
  var RNScreensTurboModule: RNScreensTurboModuleType | undefined;
  var _obtainProp: (
    shadowNodeWrapper: ShadowNodeWrapper,
    propName: string
  ) => string;
  var RN$Bridgeless: boolean | undefined;
  /**
   * @deprecated Internals of `react-native-worklets`, abstain from using in the
   *   future.
   */
  var _getAnimationTimestamp: () => number;
  /**
   * @deprecated Internals of `react-native-worklets`, abstain from using in the
   *   future.
   */
  var __frameTimestamp: number | undefined;
  var __mapperRun: (() => void) | undefined;
  var __requestMapperRunFinalizer: (finalizer: () => void) => void;
  var _maybeFlushUIUpdatesQueue: () => void;
  /** Android with the native layout route. */
  var _getNativeLayoutFrameLag: (() => number) | undefined;
  var __UI_WORKLET_RUNTIME_HOLDER: object | undefined;
  var __UI_SCHEDULER_HOLDER: object | undefined;
  var __toggleSlowAnimationsOnUIRuntime: (() => bool) | undefined;
}
