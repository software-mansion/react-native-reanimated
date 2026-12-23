'use strict';

import { Platform } from 'react-native';
import { createSynchronizable, scheduleOnRN } from 'react-native-worklets';

import { IS_JEST } from './common';
import type {
  ProcessedBackgroundImageValue,
  ProcessedColorStop,
  ProcessedDirection,
} from './common/style/processors/backgroundImage';
import type { ProcessedColor } from './common/style/processors/colors';
import {
  unprocessColor,
  unprocessColorsInProps,
} from './common/style/processors/colors';
import { unprocessObjectFit } from './common/style/processors/image';
import { unprocessVerticalAlign } from './common/style/processors/text';
import type { SettledUpdate } from './commonTypes';
import type { IAnimatedComponentInternal } from './createAnimatedComponent/commonTypes';
import { getStaticFeatureFlag } from './featureFlags';
import { ReanimatedModule } from './ReanimatedModule';

const FLUSH_INTERVAL_MS = 500;

const { major, minor } = Platform.constants.reactNativeVersion;
const SUPPORTS_URL_BACKGROUND_IMAGES = major > 0 || minor >= 90;

const SYNC_SETTLED_PROPS =
  getStaticFeatureFlag('FORCE_REACT_RENDER_FOR_SETTLED_ANIMATIONS') &&
  !getStaticFeatureFlag('USE_ANIMATION_BACKEND');

const syncRequested =
  SYNC_SETTLED_PROPS && !IS_JEST
    ? createSynchronizable(false, { fixedType: true })
    : null;

export function requestSettledPropsSync() {
  'worklet';
  if (!syncRequested) {
    return;
  }
  let shouldStartSync = false;
  syncRequested.setBlocking((requested) => {
    shouldStartSync = !requested;
    return true;
  });
  if (shouldStartSync) {
    scheduleOnRN(startSettledPropsSync);
  }
}

function startSettledPropsSync() {
  PropsRegistryGarbageCollector.startSync();
}

export const PropsRegistryGarbageCollector = {
  viewsMap: new Map<number, IAnimatedComponentInternal>(),
  intervalId: null as NodeJS.Timeout | null,

  registerView(viewTag: number, component: IAnimatedComponentInternal) {
    if (this.viewsMap.has(viewTag)) {
      // In case of nested AnimatedComponents (like <GestureDetector> with <Animated.View> inside),
      // `registerView` method is called first for the inner component (e.g. <Animated.View>)
      // and then second time for the outer component (e.g. <GestureDetector>).
      // Both of these components have the same viewTag so the inner component will be overwritten
      // with the outer one. That's why we need to skip the logic during any subsequent calls.
      return;
    }
    this.viewsMap.set(viewTag, component);
    this.startSync();
  },

  unregisterView(viewTag: number) {
    const deleted = this.viewsMap.delete(viewTag);
    if (deleted && this.viewsMap.size === 0) {
      this.unregisterInterval();
      syncRequested?.setBlocking(false);
    }
  },

  startSync() {
    if (this.viewsMap.size === 0) {
      return;
    }
    if (this.intervalId === null) {
      this.registerInterval();
    }
  },

  isViewRegistered: (viewTag: number): boolean =>
    PropsRegistryGarbageCollector.viewsMap.has(viewTag),

  syncPropsBackToReact() {
    const settledUpdates = ReanimatedModule.getSettledUpdates(
      this.isViewRegistered
    );
    for (const settledUpdate of settledUpdates) {
      const { viewTag, props, style } = settledUpdate;
      const component = this.viewsMap.get(viewTag);
      unprocessSettledUpdate(settledUpdate);
      component?._syncStylePropsBackToReact(props, style);
    }
    syncRequested?.setBlocking(false);
    if (!ReanimatedModule.hasPendingSettledUpdates(this.isViewRegistered)) {
      this.unregisterInterval();
    }
  },

  registerInterval() {
    this.intervalId = setInterval(
      this.syncPropsBackToReact.bind(this),
      FLUSH_INTERVAL_MS
    );
  },

  unregisterInterval() {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  },
};

export function unprocessSettledUpdate({
  props,
  style,
  keysLastWrittenByAnimatedStyle,
}: Omit<SettledUpdate, 'viewTag'>) {
  delete props.reanimatedTextRuns;
  unprocessColorsInProps(props);
  unprocessColorsInProps(style);
  for (const key of keysLastWrittenByAnimatedStyle) {
    const unprocess = STYLE_BUILDER_VALUE_UNPROCESSORS[key];
    if (!unprocess) {
      continue;
    }
    for (const settledValues of [props, style]) {
      if (key in settledValues) {
        settledValues[key] = unprocess(settledValues[key]);
      }
    }
  }
  if (keysLastWrittenByAnimatedStyle.includes('resizeMode')) {
    unprocessObjectFit(style);
  }
  if (keysLastWrittenByAnimatedStyle.includes('textAlignVertical')) {
    unprocessVerticalAlign(style);
  }
}

const STYLE_BUILDER_VALUE_UNPROCESSORS: Partial<
  Record<string, (value: unknown) => unknown>
> = {
  boxShadow: unprocessBoxShadow,
  backgroundImage: unprocessBackgroundImage,
  // eslint-disable-next-line eslint-core/camelcase
  experimental_backgroundImage: unprocessBackgroundImage,
};

function unprocessBoxShadow(value: unknown) {
  if (!Array.isArray(value)) {
    return value;
  }
  return (value as { color: ProcessedColor }[]).map((boxShadow) => ({
    ...boxShadow,
    color: unprocessColor(boxShadow.color),
  }));
}

function unprocessBackgroundImage(value: unknown) {
  if (!Array.isArray(value)) {
    return value;
  }
  return (value as ProcessedBackgroundImageValue[])
    .filter(({ type }) => SUPPORTS_URL_BACKGROUND_IMAGES || type !== 'url')
    .map((backgroundImage) => {
      if (backgroundImage.type === 'url') {
        return backgroundImage;
      }
      const colorStops = backgroundImage.colorStops.map(unprocessColorStop);
      if (backgroundImage.type === 'linear-gradient') {
        return {
          ...backgroundImage,
          direction: unprocessDirection(backgroundImage.direction),
          colorStops,
        };
      }
      if (backgroundImage.type === 'conic-gradient') {
        return {
          ...backgroundImage,
          from: formatGradientAngle(backgroundImage.from),
          colorStops,
        };
      }
      return { ...backgroundImage, colorStops };
    });
}

function unprocessDirection({ type, value }: ProcessedDirection) {
  return type === 'angle' ? formatGradientAngle(value) : value;
}

function formatGradientAngle(value: number) {
  const angle = String(value);
  if (!angle.includes('e')) {
    return `${angle}deg`;
  }

  // React Native accepts decimal angles only.
  const [mantissa, exponent] = String(Math.abs(value)).split('e');
  const digits = mantissa.replace('.', '');
  const point = Number(exponent) + 1;
  const decimal =
    point <= 0 ? `0.${'0'.repeat(-point)}${digits}` : digits.padEnd(point, '0');
  return `${value < 0 ? '-' : ''}${decimal}deg`;
}

function unprocessColorStop({ color, position }: ProcessedColorStop) {
  return {
    color: color === null ? null : unprocessColor(color),
    positions: position === null ? undefined : [position],
  };
}
