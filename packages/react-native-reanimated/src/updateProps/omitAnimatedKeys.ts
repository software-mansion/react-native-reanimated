'use strict';

export interface DrivingState {
  last: object;
  animations?: object;
  releasedKeys?: string[] | undefined;
}

export function omitAnimatedKeys(
  updates: Record<string, unknown>,
  animatedStates: DrivingState[]
): Record<string, unknown> | null {
  'worklet';
  let remaining: Record<string, unknown> | null = null;
  for (const key in updates) {
    const isDriven = animatedStates.some(
      ({ last, animations, releasedKeys }) =>
        (animations && key in animations) ||
        ((last as Record<string, unknown>)[key] !== undefined &&
          !releasedKeys?.includes(key))
    );
    if (!isDriven) {
      remaining ??= {};
      remaining[key] = updates[key];
    }
  }
  return remaining;
}
