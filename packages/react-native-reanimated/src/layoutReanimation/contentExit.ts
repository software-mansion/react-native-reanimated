'use strict';
import { withSpring } from '../animation';
import { logger } from '../common';
import type { ExitAnimationsValues, LayoutAnimation } from '../commonTypes';
import type { EntryOrExitLayoutType } from '../helperTypes';
import { BaseAnimationBuilder } from './animationBuilder';
import { DEFAULT_KEYFRAME_DURATION } from './animationBuilder/Keyframe';

export const MAX_SAMPLED_MOVE_MS = 10000;
export const CUT_EXIT_WARNING =
  'animateContent: the exiting animation is longer than the transition. It stops when the move lands, or after 10 s.';

/**
 * The exit of a timing preset or a `Keyframe` ends at `delay + duration` of its
 * own time. With `fitsMove`, the time after the delay fills the rest of the
 * move.
 */
export type DeclaredExitTimeline = {
  delay: number;
  duration: number;
  fitsMove: boolean;
};

export type ContentExit = {
  exit: (values: ExitAnimationsValues) => LayoutAnimation;
  moveDuration: number;
  /**
   * Undefined for a spring, a custom worklet and a random delay. Such an exit
   * runs as written until it is done.
   */
  declared?: DeclaredExitTimeline;
  sharesTables: boolean;
};

type ExitBuilder = {
  durationV?: number;
  delayV?: number;
  randomizeDelay?: boolean;
  callbackV?: (finished: boolean) => void;
  type?: unknown;
  build: () => unknown;
};

export function buildContentExit(
  exiting: EntryOrExitLayoutType,
  moveDuration: number
): ContentExit {
  const builder = exitBuilderOf(exiting);
  const declared = builder && declaredTimelineOf(builder);
  if (__DEV__) {
    warnAboutCallback(builder);
    warnAboutDeclaredCut(declared, moveDuration);
  }
  return {
    exit: (builder ? builder.build() : exiting) as ContentExit['exit'],
    moveDuration,
    declared,
    sharesTables: builder !== undefined,
  };
}

export function exitTime(
  moveTime: number,
  declared: DeclaredExitTimeline | undefined,
  moveDuration: number
): number {
  'worklet';
  if (!declared?.fitsMove) {
    return moveTime;
  }
  const { delay, duration } = declared;
  if (moveTime <= delay || moveDuration <= delay) {
    return moveTime;
  }
  return delay + ((moveTime - delay) * duration) / (moveDuration - delay);
}

export function declaredEndMoveTime(
  { delay, duration, fitsMove }: DeclaredExitTimeline,
  moveDuration: number
): number {
  'worklet';
  return fitsMove && delay < moveDuration ? moveDuration : delay + duration;
}

function exitBuilderOf(
  exiting: EntryOrExitLayoutType
): ExitBuilder | undefined {
  if (typeof exiting !== 'function') {
    return exiting as ExitBuilder;
  }
  return 'createInstance' in exiting
    ? (exiting.createInstance() as ExitBuilder)
    : undefined;
}

function declaredTimelineOf(
  builder: ExitBuilder
): DeclaredExitTimeline | undefined {
  if (builder.type === withSpring || builder.randomizeDelay) {
    return undefined;
  }
  return {
    delay: builder.delayV ?? 0,
    duration: declaredDurationOf(builder),
    fitsMove: builder.durationV === undefined,
  };
}

function declaredDurationOf(builder: ExitBuilder) {
  return builder instanceof BaseAnimationBuilder
    ? builder.getDuration()
    : builder.durationV || DEFAULT_KEYFRAME_DURATION;
}

function warnAboutCallback(builder: ExitBuilder | undefined) {
  if (builder?.callbackV) {
    logger.warnOnce(
      'animateContent: `withCallback()` of the exiting animation has no effect.',
      0
    );
  }
}

function warnAboutDeclaredCut(
  declared: DeclaredExitTimeline | undefined,
  moveDuration: number
) {
  if (!declared) {
    return;
  }
  if (declared.fitsMove && declared.delay >= moveDuration) {
    logger.warnOnce(
      'animateContent: the delay of the exiting animation is not shorter than the transition. The exit does not start.',
      0
    );
  } else if (
    declaredEndMoveTime(declared, moveDuration) >
    Math.min(moveDuration, MAX_SAMPLED_MOVE_MS)
  ) {
    logger.warnOnce(CUT_EXIT_WARNING, 0);
  }
}
