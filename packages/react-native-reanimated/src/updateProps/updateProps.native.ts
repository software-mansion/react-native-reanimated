'use strict';

import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import {
  processColorsInProps,
  processStylePropInPlace,
  processTransform,
  processTransformOrigin,
  stylePropsBuilder,
} from '../common';
import type {
  ShadowNodeWrapper,
  StyleProps,
  ViewDescriptorsWrapper,
} from '../commonTypes';
import type {
  JSPropsOperation,
  PropUpdates,
} from '../createAnimatedComponent/commonTypes';
import jsPropsUpdater from '../createAnimatedComponent/JSPropsUpdater';
import { getStaticFeatureFlag } from '../featureFlags';
import { requestSettledPropsSync } from '../PropsRegistryGarbageCollector';

const USE_ANIMATION_BACKEND = getStaticFeatureFlag('USE_ANIMATION_BACKEND');

const updateProps: (
  viewDescriptors: ViewDescriptorsWrapper,
  updates: PropUpdates,
  isAnimatedProps?: boolean
) => void = (viewDescriptors, updates, isAnimatedProps = false) => {
  'worklet';

  // TODO: Remove this if once we have SVG props builder implemented
  // We need to keep it for now to prevent regression in SVG props processing
  if (isAnimatedProps) {
    processColorsInProps(updates);
    if ('transformOrigin' in updates) {
      processStylePropInPlace(
        updates,
        'transformOrigin',
        processTransformOrigin
      );
    }
    if ('transform' in updates) {
      processStylePropInPlace(updates, 'transform', processTransform);
    }
  }

  // shortcut: the module-scope init can run after the first mapper on a fresh launch (#11502), so install the manager here too.
  if (global.UpdatePropsManager === undefined) {
    global.UpdatePropsManager = createUpdatePropsManager();
  }
  global.UpdatePropsManager.update(
    viewDescriptors,
    // Use props builder only for style updaters, since animated props
    // can contain any properties of different types, depending on the
    // component, which we cannot process properly with the props builder.
    isAnimatedProps ? updates : stylePropsBuilder.build(updates),
    isAnimatedProps
  );
};

export default updateProps;

export function releaseProps(
  _viewDescriptors: ViewDescriptorsWrapper,
  _keys: string[]
) {
  // Native views keep no copy of the props written to them.
}

export function writeStaticStyle(
  viewDescriptors: ViewDescriptorsWrapper,
  _releasedKeys: string[],
  replacements: StyleProps | null,
  _staticStyle: StyleProps
) {
  // Native layout resolves a shorthand against its longhands on its own.
  if (replacements) {
    scheduleOnUI(updateProps, viewDescriptors, replacements);
  }
}

export function updatePropsOnUI(
  viewDescriptors: ViewDescriptorsWrapper,
  updates: PropUpdates,
  isAnimatedProps = false
) {
  scheduleOnUI(updateProps, viewDescriptors, updates, isAnimatedProps);
}

function updateJSProps(operations: JSPropsOperation[]) {
  jsPropsUpdater.updateProps(operations);
}

type NativePropsOperation = {
  shadowNodeWrapper: ShadowNodeWrapper;
  updates: StyleProps;
  isAnimatedProps: boolean;
};

function hasAnyProp(object: object): boolean {
  'worklet';
  for (const _ in object) {
    return true;
  }
  return false;
}

function createUpdatePropsManager() {
  'worklet';
  const nativeOperations: NativePropsOperation[] = [];
  let jsOperations: JSPropsOperation[] = [];

  let flushPending = false;

  const processViewUpdates = (
    tag: number,
    updates: PropUpdates,
    isAnimatedProps: boolean
  ): {
    nativePropUpdates?: PropUpdates;
    jsPropUpdates?: PropUpdates;
  } => {
    const jsPropNames = global._tagToJSPropNamesMapping[tag];
    if (!jsPropNames) {
      // Fast path for the common case of a view without JS props: hand the
      // updates over as they are instead of copying them every frame. Native
      // reads them without modifying them, except with USE_ANIMATION_BACKEND,
      // which rounds text metrics in place. Animated props are the updater's
      // own object, so in that case they are copied to keep its last values.
      if (!hasAnyProp(updates)) {
        return {};
      }
      return {
        nativePropUpdates:
          isAnimatedProps && USE_ANIMATION_BACKEND ? { ...updates } : updates,
      };
    }
    let nativePropUpdates: Record<string, unknown> | undefined;
    let jsPropUpdates: Record<string, unknown> | undefined;
    for (const propName in updates) {
      if (jsPropNames[propName]) {
        jsPropUpdates ??= {};
        jsPropUpdates[propName] = (updates as Record<string, unknown>)[
          propName
        ];
      } else {
        nativePropUpdates ??= {};
        nativePropUpdates[propName] = (updates as Record<string, unknown>)[
          propName
        ];
      }
    }
    return { nativePropUpdates, jsPropUpdates };
  };

  return {
    update(
      viewDescriptors: ViewDescriptorsWrapper,
      updates: PropUpdates,
      isAnimatedProps: boolean
    ) {
      viewDescriptors.value.forEach(({ tag, shadowNodeWrapper }) => {
        const viewTag = tag as number;
        const { nativePropUpdates, jsPropUpdates } = processViewUpdates(
          viewTag,
          updates,
          isAnimatedProps
        );

        if (nativePropUpdates) {
          nativeOperations.push({
            shadowNodeWrapper,
            updates: nativePropUpdates,
            isAnimatedProps,
          });
        }
        if (jsPropUpdates) {
          jsOperations.push({
            tag: viewTag,
            updates: jsPropUpdates,
          });
        }

        if (nativePropUpdates || jsPropUpdates) {
          this.requestFlush();
        }
      });
    },
    requestFlush() {
      if (!flushPending) {
        global.__requestMapperRunFinalizer(this.flush);
        flushPending = true;
      }
    },
    flush(this: void) {
      if (nativeOperations.length) {
        global._updateProps!(nativeOperations);
        nativeOperations.length = 0;
        requestSettledPropsSync();
      }
      if (jsOperations.length) {
        // Fresh array each flush: scheduleOnRN caches serialized args by identity.
        scheduleOnRN(updateJSProps, jsOperations);
        jsOperations = [];
      }
      flushPending = false;
      if (!USE_ANIMATION_BACKEND) {
        global._maybeFlushUIUpdatesQueue();
      }
    },
  };
}

// is-tree-shakable-suppress
scheduleOnUI(() => {
  'worklet';
  // Keep an existing manager: the first update may have installed it already.
  if (global.UpdatePropsManager === undefined) {
    global.UpdatePropsManager = createUpdatePropsManager();
  }
});
