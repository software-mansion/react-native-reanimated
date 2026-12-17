'use strict';

export function omitAnimatedKeys(
  updates: Record<string, unknown>,
  animatedStates: { last: object }[]
): Record<string, unknown> | null {
  'worklet';
  let remaining: Record<string, unknown> | null = null;
  for (const key in updates) {
    if (!animatedStates.some(({ last }) => key in last)) {
      remaining ??= {};
      remaining[key] = updates[key];
    }
  }
  return remaining;
}
