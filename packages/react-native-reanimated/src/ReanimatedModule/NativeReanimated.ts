'use strict';

import type { SerializableRef, WorkletFunction } from 'react-native-worklets';
import {
  getUIRuntimeHolder,
  getUISchedulerHolder,
} from 'react-native-worklets';

import { IS_JEST } from '../common';
import type {
  InternalHostInstance,
  LayoutAnimationBatchItem,
  SensorValue,
  SettledUpdate,
  ShadowNodeWrapper,
  StyleProps,
} from '../commonTypes';
import type {
  CSSAnimationUpdates,
  CSSEventHandler,
  CSSPseudoStyleConfig,
  CSSTransitionConfig,
  NormalizedCSSAnimationKeyframesConfig,
} from '../css/native';
import { getShadowNodeWrapperFromRef } from '../fabricUtils';
import { checkCppVersion } from '../platform-specific/checkCppVersion';
import { jsVersion } from '../platform-specific/jsVersion';
import { ReanimatedTurboModule } from '../specs';
import type {
  IReanimatedModule,
  ReanimatedModuleProxy,
} from './reanimatedModuleProxy';

export function createNativeReanimatedModule(): IReanimatedModule {
  return new NativeReanimatedModule();
}

function assertSingleReanimatedInstance() {
  if (
    global._REANIMATED_VERSION_JS !== undefined &&
    global._REANIMATED_VERSION_JS !== jsVersion
  ) {
    throw new Error(
      `[Reanimated] Another instance of Reanimated was detected.
See \`https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#another-instance-of-reanimated-was-detected\` for more details. Previous: ${global._REANIMATED_VERSION_JS}, current: ${jsVersion}.`
    );
  }
}

class NativeReanimatedModule implements IReanimatedModule {
  /**
   * We keep the instance of `WorkletsModule` here to keep correct coupling of
   * the modules and initialization order.
   */
  #reanimatedModuleProxy: ReanimatedModuleProxy;
  constructor() {
    // These checks have to split since version checking depend on the execution order
    if (__DEV__) {
      assertSingleReanimatedInstance();
      // Required lazily so that Metro drops the check, Worklets' package.json and
      // semver from production bundles when inlineRequires is off.
      // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-var-requires
      require('../platform-specific/workletsVersion').assertWorkletsVersion();
    }
    global._REANIMATED_VERSION_JS = jsVersion;

    if (ReanimatedTurboModule && !installTurboModule()) {
      throw new Error(
        '[Reanimated] Failed to install the native module because React Native has no active surface on its discarded instance. This happens when the app is reloaded while a previous reload is still in progress, for example during an OTA update immediately upon launch. No action is required; the app will continue to function as usual.'
      );
    }

    if (global.__reanimatedModuleProxy === undefined) {
      throw new Error(
        `[Reanimated] Native part of Reanimated doesn't seem to be initialized.
See https://docs.swmansion.com/react-native-reanimated/docs/guides/troubleshooting#native-part-of-reanimated-doesnt-seem-to-be-initialized for more details.`
      );
    }
    if (__DEV__ && !globalThis.RN$Bridgeless && !IS_JEST) {
      throw new Error(
        '[Reanimated] Reanimated 4 supports only the React Native New Architecture and web.'
      );
    }
    if (__DEV__) {
      checkCppVersion();
    }
    this.#reanimatedModuleProxy = global.__reanimatedModuleProxy;
  }

  isSensorAvailable(sensorType: number) {
    return this.#reanimatedModuleProxy.isSensorAvailable(sensorType);
  }

  registerSensor(
    sensorType: number,
    interval: number,
    iosReferenceFrame: number,
    handler: SerializableRef<(data: SensorValue) => void>
  ) {
    return this.#reanimatedModuleProxy.registerSensor(
      sensorType,
      interval,
      iosReferenceFrame,
      handler
    );
  }

  unregisterSensor(sensorId: number) {
    return this.#reanimatedModuleProxy.unregisterSensor(sensorId);
  }

  registerEventHandler<T>(
    eventHandler: SerializableRef<T>,
    eventName: string,
    emitterReactTag: number
  ) {
    return this.#reanimatedModuleProxy.registerEventHandler(
      eventHandler,
      eventName,
      emitterReactTag
    );
  }

  unregisterEventHandler(id: number) {
    return this.#reanimatedModuleProxy.unregisterEventHandler(id);
  }

  getViewProp<T>(
    viewTag: number,
    propName: string,
    component: InternalHostInstance,
    callback: (result: T) => void
  ) {
    const shadowNodeWrapper = getShadowNodeWrapperFromRef(component);
    return this.#reanimatedModuleProxy.getViewProp(
      shadowNodeWrapper,
      propName,
      callback
    );
  }

  configureLayoutAnimationBatch(
    layoutAnimationsBatch: LayoutAnimationBatchItem[]
  ) {
    this.#reanimatedModuleProxy.configureLayoutAnimationBatch(
      layoutAnimationsBatch
    );
  }

  layoutAnimationViewDidUnmount(
    shadowNodeWrapper: ShadowNodeWrapper,
    reanimatedID: number
  ) {
    this.#reanimatedModuleProxy.layoutAnimationViewDidUnmount(
      shadowNodeWrapper,
      reanimatedID
    );
  }

  layoutAnimationViewDidMountAgain(viewTag: number) {
    this.#reanimatedModuleProxy.layoutAnimationViewDidMountAgain(viewTag);
  }

  setShouldAnimateExitingForTag(viewTag: number, shouldAnimate: boolean) {
    this.#reanimatedModuleProxy.setShouldAnimateExitingForTag(
      viewTag,
      shouldAnimate
    );
  }

  getStaticFeatureFlag(name: string): boolean {
    return this.#reanimatedModuleProxy.getStaticFeatureFlag(name);
  }

  setDynamicFeatureFlag(name: string, value: boolean) {
    this.#reanimatedModuleProxy.setDynamicFeatureFlag(name, value);
  }

  subscribeForKeyboardEvents(
    handler: SerializableRef<WorkletFunction>,
    isStatusBarTranslucent: boolean,
    isNavigationBarTranslucent: boolean
  ) {
    return this.#reanimatedModuleProxy.subscribeForKeyboardEvents(
      handler,
      isStatusBarTranslucent,
      isNavigationBarTranslucent
    );
  }

  unsubscribeFromKeyboardEvents(listenerId: number) {
    this.#reanimatedModuleProxy.unsubscribeFromKeyboardEvents(listenerId);
  }

  setViewStyle(viewTag: number, style: StyleProps) {
    this.#reanimatedModuleProxy.setViewStyle(viewTag, style);
  }

  setCSSEventHandler(handler: CSSEventHandler) {
    this.#reanimatedModuleProxy.setCSSEventHandler(handler);
  }

  createDetachedShadowNodeWrapper(shadowNodeWrapper: ShadowNodeWrapper) {
    return this.#reanimatedModuleProxy.createDetachedShadowNodeWrapper(
      shadowNodeWrapper
    );
  }

  markNodeAsRemovable(shadowNodeWrapper: ShadowNodeWrapper) {
    this.#reanimatedModuleProxy.markNodeAsRemovable(shadowNodeWrapper);
  }

  unmarkNodeAsRemovable(viewTag: number) {
    this.#reanimatedModuleProxy.unmarkNodeAsRemovable(viewTag);
  }

  registerCSSKeyframes(
    animationName: string,
    compoundComponentName: string,
    keyframesConfig: NormalizedCSSAnimationKeyframesConfig
  ) {
    this.#reanimatedModuleProxy.registerCSSKeyframes(
      animationName,
      compoundComponentName,
      keyframesConfig
    );
  }

  unregisterCSSKeyframes(animationName: string, compoundComponentName: string) {
    this.#reanimatedModuleProxy.unregisterCSSKeyframes(
      animationName,
      compoundComponentName
    );
  }

  applyCSSAnimations(
    shadowNodeWrapper: ShadowNodeWrapper,
    compoundComponentName: string,
    animationUpdates: CSSAnimationUpdates
  ) {
    this.#reanimatedModuleProxy.applyCSSAnimations(
      shadowNodeWrapper,
      compoundComponentName,
      animationUpdates
    );
  }

  unregisterCSSAnimations(viewTag: number) {
    this.#reanimatedModuleProxy.unregisterCSSAnimations(viewTag);
  }

  runCSSTransition(
    shadowNodeWrapper: ShadowNodeWrapper,
    transitionConfig: CSSTransitionConfig,
    eventMask: number
  ): void {
    this.#reanimatedModuleProxy.runCSSTransition(
      shadowNodeWrapper,
      transitionConfig,
      eventMask
    );
  }

  unregisterCSSTransition(viewTag: number) {
    this.#reanimatedModuleProxy.unregisterCSSTransition(viewTag);
  }

  getSettledUpdates(
    isViewRegistered: (viewTag: number) => boolean
  ): SettledUpdate[] {
    return this.#reanimatedModuleProxy.getSettledUpdates(isViewRegistered);
  }

  hasPendingSettledUpdates(
    isViewRegistered: (viewTag: number) => boolean
  ): boolean {
    return this.#reanimatedModuleProxy.hasPendingSettledUpdates(
      isViewRegistered
    );
  }

  registerPseudoStyles(
    shadowNodeWrapper: ShadowNodeWrapper,
    config: CSSPseudoStyleConfig
  ) {
    this.#reanimatedModuleProxy.registerPseudoStyles(shadowNodeWrapper, config);
  }

  unregisterPseudoStyles(viewTag: number) {
    this.#reanimatedModuleProxy.unregisterPseudoStyles(viewTag);
  }
}

function installTurboModule() {
  if (globalThis.__reanimatedModuleProxy) {
    return true;
  }

  globalThis.__UI_WORKLET_RUNTIME_HOLDER = getUIRuntimeHolder();
  globalThis.__UI_SCHEDULER_HOLDER = getUISchedulerHolder();
  const status = ReanimatedTurboModule!.installTurboModule();
  Reflect.deleteProperty(globalThis, '__UI_WORKLET_RUNTIME_HOLDER');
  Reflect.deleteProperty(globalThis, '__UI_SCHEDULER_HOLDER');
  return status;
}
