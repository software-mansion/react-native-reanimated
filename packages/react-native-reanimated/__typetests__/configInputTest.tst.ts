import { describe, expect, test } from 'tstyche';

import type {
  FadeContentConfig,
  useAnimatedScrollHandler,
  useAnimatedSensor,
  WithDecayConfig,
  WithTimingConfig,
} from '..';

// Under exactOptionalPropertyTypes `Required` keeps a declared `| undefined`.
type KeysRejectingUndefined<T> = {
  [K in keyof T]-?: undefined extends Required<T>[K] ? never : K;
}[keyof T];

type SensorUserConfig = NonNullable<Parameters<typeof useAnimatedSensor>[1]>;

type ScrollHandlerMap = Exclude<
  Parameters<typeof useAnimatedScrollHandler>[0],
  (...args: never[]) => unknown
>;

describe('config inputs', () => {
  test('accept undefined for every key the runtime reads as unset', () => {
    expect<KeysRejectingUndefined<WithTimingConfig>>().type.toBe<never>();
    expect<
      KeysRejectingUndefined<
        Exclude<WithDecayConfig, { rubberBandEffect: true }>
      >
    >().type.toBe<never>();
    expect<KeysRejectingUndefined<SensorUserConfig>>().type.toBe<never>();
    expect<KeysRejectingUndefined<ScrollHandlerMap>>().type.toBe<never>();
    expect<KeysRejectingUndefined<FadeContentConfig>>().type.toBe<never>();
    expect<
      KeysRejectingUndefined<NonNullable<FadeContentConfig['fadeOut']>>
    >().type.toBe<never>();
    expect<
      KeysRejectingUndefined<NonNullable<FadeContentConfig['fadeIn']>>
    >().type.toBe<never>();
  });

  test('keep the keys a rubber band decay requires', () => {
    expect<
      KeysRejectingUndefined<
        Extract<WithDecayConfig, { rubberBandEffect: true }>
      >
    >().type.toBe<'rubberBandEffect' | 'clamp'>();
  });
});
