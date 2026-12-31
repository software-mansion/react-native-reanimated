'use strict';
import { logger } from '../../common';
import type { AnimatableValue, Animation, Timestamp } from '../../commonTypes';
import type { SpringConfig } from './springConfigs';

// This type contains all the properties from SpringConfig, which are changed to be required,
// except for optional 'reduceMotion' and 'clamp'
export type DefaultSpringConfig = {
  [K in keyof Required<SpringConfig>]: K extends 'reduceMotion' | 'clamp'
    ? Required<SpringConfig>[K] | undefined
    : Exclude<Required<SpringConfig>[K], undefined>;
};
export type WithSpringConfig = SpringConfig;

export interface SpringConfigInner {
  useDuration: boolean;
  skipAnimation: boolean;
}

export type ResolvableSpringConfig = Omit<
  DefaultSpringConfig & SpringConfigInner,
  'reduceMotion'
>;

type SpringMotion = { zeta: number; omega0: number; omega1: number };

/**
 * `initialEnergy` uses the velocity of the configuration, also when the spring
 * starts with a different velocity `v0`.
 */
export type SpringStart = SpringMotion & {
  x0: number;
  v0: number;
  stiffness: number;
  /**
   * True when `clamp` raised `zeta`. The motion then keeps `omega1`, so its
   * energy can increase again after it is below `energyThreshold`.
   */
  clampRaisesZeta: boolean;
  initialEnergy: number;
};

type SpringState = { displacement: number; velocity: number };

export interface SpringAnimation extends Animation<SpringAnimation> {
  current: AnimatableValue;
  toValue: AnimatableValue;
  velocity: number;
  lastTimestamp: Timestamp;
  startTimestamp: Timestamp;
  startValue: number;
  zeta: number;
  omega0: number;
  omega1: number;
  initialEnergy: number;
}

export interface InnerSpringAnimation
  extends Omit<SpringAnimation, 'toValue' | 'current'>, SpringMotion {
  toValue: number;
  current: number;
}

export const LARGEST_SPRING_STEP_MS = 64;
const SETTLE_TIME_TOLERANCE_S = 1e-12;

export function checkIfConfigIsValid(config: DefaultSpringConfig): boolean {
  'worklet';
  let errorMessage = '';
  (
    ['stiffness', 'damping', 'dampingRatio', 'mass', 'energyThreshold'] as const
  ).forEach((prop) => {
    const value = config[prop];
    if (value <= 0) {
      errorMessage += `, ${prop} must be grater than zero but got ${value}`;
    }
  });

  if (config.duration < 0) {
    errorMessage += `, duration can't be negative, got ${config.duration}`;
  }

  if (
    config.clamp?.min !== undefined &&
    config.clamp.max !== undefined &&
    config.clamp.min > config.clamp.max
  ) {
    errorMessage += `, clamp.min should be lower than clamp.max, got clamp: {min: ${config.clamp.min}, max: ${config.clamp.max}} `;
  }

  if (errorMessage !== '') {
    logger.warn('Invalid spring config' + errorMessage);
  }

  return errorMessage === '';
}

function bisectRoot({
  min,
  max,
  func,
  precision,
  maxIterations = 20,
}: {
  min: number;
  max: number;
  func: (x: number) => number;
  precision: number;
  maxIterations?: number;
}) {
  'worklet';
  const direction = func(max) >= func(min) ? 1 : -1;
  let idx = maxIterations;
  let current = (max + min) / 2;
  let value = func(current);
  while (Math.abs(value) > precision && idx > 0) {
    idx -= 1;

    if (value * direction < 0) {
      min = current;
    } else {
      max = current;
    }
    current = (min + max) / 2;
    value = func(current);
  }
  return current;
}

function initialCalculations(
  stiffness = 0,
  config: ResolvableSpringConfig
): {
  zeta: number;
  omega0: number;
  omega1: number;
} {
  'worklet';

  if (config.skipAnimation) {
    return { zeta: 0, omega0: 0, omega1: 0 };
  }

  if (config.useDuration) {
    const { mass: m, dampingRatio: zeta } = config;

    /**
     * Omega0 and omega1 denote angular frequency and natural angular frequency,
     * see this link for formulas:
     * https://courses.lumenlearning.com/suny-osuniversityphysics/chapter/15-5-damped-oscillations/
     */
    const omega0 = Math.sqrt(stiffness / m);
    const omega1 = zeta < 1 ? omega0 * Math.sqrt(1 - zeta ** 2) : 0;

    return { zeta, omega0, omega1 };
  } else {
    const { damping: c, mass: m, stiffness: k } = config;

    const zeta = c / (2 * Math.sqrt(k * m)); // damping ratio
    const omega0 = Math.sqrt(k / m); // undamped angular frequency of the oscillator (rad/ms)
    const omega1 = zeta < 1 ? omega0 * Math.sqrt(1 - zeta ** 2) : 0; // exponential decay

    return { zeta, omega0, omega1 };
  }
}

/**
 * We make an assumption that we can manipulate zeta without changing duration
 * of movement. According to theory this change is small and tests shows that we
 * can indeed ignore it.
 */
function scaleZetaToMatchClamps(
  zeta: number,
  toValue: number,
  x0: number,
  clamp: { min?: number | undefined; max?: number | undefined }
): number {
  'worklet';
  if (x0 === 0) {
    return zeta;
  }

  const [firstBound, secondBound] =
    x0 <= 0 ? [clamp.min, clamp.max] : [clamp.max, clamp.min];

  /**
   * The extrema we get from equation below are relative (we obtain a ratio), To
   * get absolute extrema we convert it as follows:
   *
   * AbsoluteExtremum = x0 ± RelativeExtremum * (toValue - x0) Where ± denotes:
   *
   * - If extremum is over the target
   * - Otherwise
   */

  const relativeExtremum1 =
    secondBound !== undefined
      ? Math.abs((secondBound - toValue) / x0)
      : undefined;

  const relativeExtremum2 =
    firstBound !== undefined
      ? Math.abs((firstBound - toValue) / x0)
      : undefined;

  /**
   * Use this formula http://hyperphysics.phy-astr.gsu.edu/hbase/oscda.html to
   * calculate first two extrema. These extrema are located where cos = +- 1
   *
   * Therefore the first two extrema are:
   *
   *     Math.exp(-zeta * Math.PI);      (over the target)
   *     Math.exp(-zeta * 2 * Math.PI);  (before the target)
   */

  const newZeta1 =
    relativeExtremum1 !== undefined
      ? Math.abs(Math.log(relativeExtremum1) / Math.PI)
      : undefined;

  const newZeta2 =
    relativeExtremum2 !== undefined
      ? Math.abs(Math.log(relativeExtremum2) / (2 * Math.PI))
      : undefined;

  const zetaSatisfyingClamp = [newZeta1, newZeta2].filter(
    (x: number | undefined): x is number => x !== undefined
  );
  // The bigger is zeta the smaller are bounces, we return the biggest one
  // because it should satisfy all conditions
  return Math.max(...zetaSatisfyingClamp, zeta);
}

export function getEnergy(
  displacement: number,
  velocity: number,
  stiffness: number,
  mass: number
) {
  'worklet';
  const potentialEnergy = 0.5 * stiffness * displacement ** 2;
  const kineticEnergy = 0.5 * mass * velocity ** 2;
  return potentialEnergy + kineticEnergy;
}

type StiffnessEntry = Pick<
  ResolvableSpringConfig,
  'dampingRatio' | 'energyThreshold' | 'mass' | 'duration'
> & {
  x0: number;
  v0: number;
  stiffness: number;
};

/** One entry for each of `originX`, `originY`, `width` and `height`. */
const CACHED_STIFFNESSES = 4;

export type SpringCache = {
  stiffnesses: StiffnessEntry[];
  settleTime?: { inputs: (number | boolean)[]; durationMs: number };
};

/** Runs before initial */
function calculateNewStiffnessToMatchDuration(
  x0: number,
  config: ResolvableSpringConfig,
  v0: number,
  cache?: SpringCache
) {
  'worklet';
  if (config.skipAnimation) {
    return 0;
  }

  const min = Number.EPSILON;
  const max = 8e3; /* Stiffness for 8ms animation doesn't exceed 2e3, we add some safety margin on top of that. */
  if (x0 === 0 && v0 === 0) {
    // The energy ratio is 0 / 0, so the search cannot improve its first estimate.
    return (min + max) / 2;
  }

  /**
   * Use this formula:
   * https://phys.libretexts.org/Bookshelves/University_Physics/Book%3A_University_Physics_(OpenStax)/Book%3A_University_Physics_I_-_Mechanics_Sound_Oscillations_and_Waves_(OpenStax)/15%3A_Oscillations/15.06%3A_Damped_Oscillations
   * to find the asymptote and estimate the damping that gives us the expected
   * duration
   *
   *          ⎛ ⎛ c⎞           ⎞
   *          ⎜-⎜──⎟ ⋅ duration⎟
   *          ⎝ ⎝2m⎠           ⎠
   *     A ⋅ e                   = threshold
   */
  const {
    dampingRatio: zeta,
    energyThreshold: threshold,
    mass: m,
    duration: targetDuration,
  } = config;

  const known = cache?.stiffnesses.find(
    (entry) =>
      entry.x0 === x0 &&
      entry.v0 === v0 &&
      entry.dampingRatio === zeta &&
      entry.energyThreshold === threshold &&
      entry.mass === m &&
      entry.duration === targetDuration
  );
  if (known) {
    return known.stiffness;
  }

  const energyDiffForStiffness = (stiffness: number) => {
    const perceptualCoefficient = 1.5;
    const MILLISECONDS_IN_SECOND = 1000;

    const settlingDuration =
      (targetDuration * perceptualCoefficient) / MILLISECONDS_IN_SECOND;
    const omega0 = Math.sqrt(stiffness / m) * zeta;

    const envelope = Math.exp(-omega0 * settlingDuration);
    const slope = v0 + x0 * omega0;
    const xtk = (x0 + slope * settlingDuration) * envelope;
    const vtk = xtk * -omega0 + slope * envelope;

    const e0 = getEnergy(x0, v0, stiffness, m);

    const etk = getEnergy(xtk, vtk, stiffness, m);

    const energyFraction = etk / e0;

    return energyFraction - threshold;
  };

  const precision = config.energyThreshold * 1e-3; // Experimentally seems to be good enough.

  // Bisection turns out to be much faster than Newton's method in our case
  const stiffness = bisectRoot({
    min,
    max,
    func: energyDiffForStiffness,
    precision,
    maxIterations: 100,
  });
  if (cache) {
    const { stiffnesses } = cache;
    if (stiffnesses.length === CACHED_STIFFNESSES) {
      stiffnesses.shift();
    }
    stiffnesses.push({
      x0,
      v0,
      dampingRatio: zeta,
      energyThreshold: threshold,
      mass: m,
      duration: targetDuration,
      stiffness,
    });
  }
  return stiffness;
}

export function springStateAt(
  { zeta, omega0, omega1 }: SpringMotion,
  x0: number,
  v0: number,
  t: number
): SpringState {
  'worklet';
  if (zeta < 1) {
    const sin1 = Math.sin(omega1 * t);
    const cos1 = Math.cos(omega1 * t);

    const underDampedEnvelope = Math.exp(-zeta * omega0 * t);
    const underDampedFrag1 =
      underDampedEnvelope *
      (sin1 * ((v0 + zeta * omega0 * x0) / omega1) + x0 * cos1);

    // This looks crazy -- it's actually just the derivative of the oscillation function
    const underDampedVelocity =
      -zeta * omega0 * underDampedFrag1 +
      underDampedEnvelope *
        (cos1 * (v0 + zeta * omega0 * x0) - omega1 * x0 * sin1);

    return { displacement: underDampedFrag1, velocity: underDampedVelocity };
  }

  const criticallyDampedEnvelope = Math.exp(-omega0 * t);
  const criticallyDampedFrag1 = x0 + (v0 + omega0 * x0) * t;

  return {
    displacement: criticallyDampedEnvelope * criticallyDampedFrag1,
    velocity:
      criticallyDampedEnvelope * -omega0 * criticallyDampedFrag1 +
      criticallyDampedEnvelope * (v0 + omega0 * x0),
  };
}

export function isAnimationTerminatingCalculation(
  animation: InnerSpringAnimation,
  config: DefaultSpringConfig & SpringConfigInner
): boolean {
  'worklet';
  const { toValue, velocity, startValue, current, initialEnergy } = animation;

  if (config.overshootClamping) {
    const leftBound = startValue >= 0 ? toValue : toValue + startValue;
    const rightBound = leftBound + Math.abs(startValue);
    if (current < leftBound || current > rightBound) {
      return true;
    }
  }
  const currentEnergy = getEnergy(
    toValue - current,
    velocity,
    config.stiffness,
    config.mass
  );

  return currentEnergy / initialEnergy <= config.energyThreshold;
}

function firstTimeWhere(
  predicate: (t: number) => boolean,
  step: number,
  longestTime: number
) {
  'worklet';
  if (!Number.isFinite(step) || step <= 0) {
    return Infinity;
  }
  if (predicate(0)) {
    return 0;
  }
  let before = 0;
  let after = step;
  while (!predicate(after)) {
    if (after > longestTime) {
      return Infinity;
    }
    before = after;
    after += step;
  }
  while (after - before > SETTLE_TIME_TOLERANCE_S) {
    const middle = (before + after) / 2;
    if (predicate(middle)) {
      after = middle;
    } else {
      before = middle;
    }
  }
  return after;
}

/**
 * The rates in 1/s of the motion of `springStateAt`: `decay` of its envelope
 * and `frequency` of its oscillation, 0 for `zeta` 1 or more.
 */
export function springRatesOf({ zeta, omega0, omega1 }: SpringMotion): {
  decay: number;
  frequency: number;
} {
  'worklet';
  return zeta < 1
    ? { decay: zeta * omega0, frequency: omega1 }
    : { decay: omega0, frequency: 0 };
}

function scanStep(motion: SpringMotion) {
  'worklet';
  const { decay, frequency } = springRatesOf(motion);
  return 1 / (4 * Math.hypot(decay, frequency));
}

export function velocityTowardTarget(
  velocity: number,
  displacement: number
): number {
  'worklet';
  const pointsAway =
    (displacement < 0 && velocity < 0) || (displacement > 0 && velocity > 0);
  return pointsAway ? 0 : velocity;
}

/**
 * The start of a spring from `start` to `toValue`. `velocity` is the velocity
 * before the clip of `velocityTowardTarget`.
 */
export function springStartOf(
  config: ResolvableSpringConfig,
  toValue: number,
  start: number,
  velocity: number,
  cache?: SpringCache
): SpringStart {
  'worklet';
  const x0 = start - toValue;
  const v0 = velocityTowardTarget(velocity, x0);
  const stiffness = config.useDuration
    ? calculateNewStiffnessToMatchDuration(x0, config, v0, cache)
    : config.stiffness;
  const { zeta, omega0, omega1 } = initialCalculations(stiffness, config);
  const playedZeta =
    config.clamp === undefined
      ? zeta
      : scaleZetaToMatchClamps(zeta, toValue, x0, config.clamp);

  return {
    x0,
    v0,
    zeta: playedZeta,
    omega0,
    omega1,
    stiffness,
    clampRaisesZeta: playedZeta > zeta,
    initialEnergy: getEnergy(x0, config.velocity, stiffness, config.mass),
  };
}

/**
 * Gives the first time in ms at which `isAnimationTerminatingCalculation` is
 * true for the continuous motion, or `Infinity` after `longestMs`. It uses the
 * state divided by `x0`, so equal normalized inputs give equal times. `x0` and
 * `initialEnergy` are not 0.
 */
export function springSettleTime(
  config: ResolvableSpringConfig,
  springStart: SpringStart,
  longestMs: number,
  cache?: SpringCache
): number {
  'worklet';
  const { x0, v0, stiffness, initialEnergy, zeta, omega0, omega1 } =
    springStart;
  const { mass, energyThreshold, overshootClamping } = config;
  const startEnergy = initialEnergy / x0 ** 2;
  const velocityRatio = v0 / x0;
  const inputs = [
    zeta,
    omega0,
    omega1,
    velocityRatio,
    stiffness,
    mass,
    startEnergy,
    energyThreshold,
    overshootClamping,
    longestMs,
  ];
  const last = cache?.settleTime;
  if (last && inputs.every((value, i) => value === last.inputs[i])) {
    return last.durationMs;
  }

  const hasEnded = (t: number) => {
    const { displacement, velocity } = springStateAt(
      springStart,
      1,
      velocityRatio,
      t
    );
    if (overshootClamping && (displacement < 0 || displacement > 1)) {
      return true;
    }
    const energy = getEnergy(displacement, velocity, stiffness, mass);
    return energy / startEnergy <= energyThreshold;
  };

  const durationMs =
    firstTimeWhere(hasEnded, scanStep(springStart), longestMs / 1000) * 1000;
  if (cache) {
    cache.settleTime = { inputs, durationMs };
  }
  return durationMs;
}
