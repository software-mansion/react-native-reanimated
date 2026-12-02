'use strict';
import { scheduleOnRN } from 'react-native-worklets';

import { withStyleAnimation } from '../animation';
import type { StyleLayoutAnimation } from '../animation/commonTypes';
import type {
  AffineMatrix,
  AffineMatrixFlat,
} from '../animation/transformationMatrix/matrixUtils';
import {
  flatten,
  multiplyMatrices,
  unflatten,
} from '../animation/transformationMatrix/matrixUtils';
import { logger } from '../common';
import type {
  ExitAnimationsValues,
  LayoutAnimation,
  StyleProps,
} from '../commonTypes';
import type { ContentExit } from './contentExit';
import {
  CUT_EXIT_WARNING,
  declaredEndMoveTime,
  exitTime,
  MAX_SAMPLED_MOVE_MS,
} from './contentExit';

/**
 * The samples of a table before the last one are `moveDuration / intervals`
 * apart. The last sample is at `endProgress` of the move. A child with the
 * index `-1` has no table.
 */
export type ContentExitTables = {
  intervals: number;
  tables: ContentExitTable[];
  tableOfChild: number[];
};

export type ContentExitTable = {
  samples: Float64Array;
  hasGeometry: boolean;
  hasOriginX: boolean;
  hasOriginY: boolean;
  endProgress: number;
};

export const GEOMETRY_SAMPLE_SIZE = 19;
const NO_TABLE = -1;
const SAMPLES_PER_SECOND = 60;
const SUPPORTED_KEYS = ['opacity', 'transform', 'originX', 'originY'];
const IDENTITY_MATRIX: AffineMatrixFlat = [
  1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
];

function warnOnce(message: string) {
  logger.warnOnce(message, 0);
}

function finiteNumber(value: unknown): number | undefined {
  'worklet';
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function angleInRadians(angle: unknown): number | undefined {
  'worklet';
  if (typeof angle !== 'string') {
    return finiteNumber(angle);
  }
  const match = /^(-?\d*\.?\d+(?:e[-+]?\d+)?)(deg|rad)$/.exec(angle);
  const value = finiteNumber(Number(match?.[1]));
  if (value === undefined) {
    return undefined;
  }
  return match![2] === 'deg' ? (value * Math.PI) / 180 : value;
}

function matrixWith(
  cells: [index: number, value: number | undefined][]
): AffineMatrix | undefined {
  'worklet';
  const matrix = [...IDENTITY_MATRIX] as AffineMatrixFlat;
  for (const [index, value] of cells) {
    if (finiteNumber(value) === undefined) {
      return undefined;
    }
    matrix[index] = value!;
  }
  return unflatten(matrix);
}

// The matrices are those of React Native: a point is a row vector.
function operationMatrix(
  key: string,
  value: unknown
): AffineMatrix | undefined {
  'worklet';
  const number = finiteNumber(value);
  const angle = angleInRadians(value);
  const cos = angle === undefined ? undefined : Math.cos(angle);
  const sin = angle === undefined ? undefined : Math.sin(angle);
  const minusSin = sin === undefined ? undefined : -sin;
  const tan = angle === undefined ? undefined : Math.tan(angle);
  switch (key) {
    case 'matrix':
      return Array.isArray(value) &&
        value.length === 16 &&
        value.every((cell) => finiteNumber(cell) !== undefined)
        ? unflatten(value as AffineMatrixFlat)
        : undefined;
    case 'translateX':
      return matrixWith([[12, number]]);
    case 'translateY':
      return matrixWith([[13, number]]);
    case 'scale':
      return matrixWith([
        [0, number],
        [5, number],
        [10, number],
      ]);
    case 'scaleX':
      return matrixWith([[0, number]]);
    case 'scaleY':
      return matrixWith([[5, number]]);
    case 'perspective':
      return matrixWith([[11, number === undefined ? undefined : -1 / number]]);
    case 'rotate':
    case 'rotateZ':
      return matrixWith([
        [0, cos],
        [1, sin],
        [4, minusSin],
        [5, cos],
      ]);
    case 'rotateX':
      return matrixWith([
        [5, cos],
        [6, sin],
        [9, minusSin],
        [10, cos],
      ]);
    case 'rotateY':
      return matrixWith([
        [0, cos],
        [2, minusSin],
        [8, sin],
        [10, cos],
      ]);
    case 'skewX':
      return matrixWith([[4, tan]]);
    case 'skewY':
      return matrixWith([[1, tan]]);
    default:
      return undefined;
  }
}

// In a transform array [a, b], b applies first.
function transformMatrix(transform: unknown): AffineMatrix | undefined {
  'worklet';
  if (!Array.isArray(transform)) {
    return undefined;
  }
  let matrix = unflatten(IDENTITY_MATRIX);
  for (const operation of transform as Record<string, unknown>[]) {
    for (const key in operation) {
      const operationAsMatrix = operationMatrix(key, operation[key]);
      if (!operationAsMatrix) {
        return undefined;
      }
      matrix = multiplyMatrices(operationAsMatrix, matrix);
    }
  }
  return matrix;
}

function warnAboutIgnoredKeys(keys: string[]) {
  'worklet';
  if (__DEV__ && keys.length > 0) {
    scheduleOnRN(
      warnOnce,
      `animateContent: the exiting animation supports only ${SUPPORTED_KEYS.join(', ')} with numbers. ${keys.join(', ')} has no effect.`
    );
  }
}

function supportedAnimations(animations: StyleProps): StyleProps {
  'worklet';
  const supported: StyleProps = {};
  for (const key of Object.keys(animations)) {
    if (SUPPORTED_KEYS.includes(key)) {
      supported[key] = animations[key];
    }
  }
  warnAboutIgnoredKeys(
    Object.keys(animations).filter((key) => !(key in supported))
  );
  return supported;
}

type ExitSample = {
  opacity: number;
  originX: number;
  originY: number;
  matrix: AffineMatrix | undefined;
};

function exitSampleOf(style: StyleProps): ExitSample {
  'worklet';
  const opacity = finiteNumber(style.opacity ?? 1);
  const originX = finiteNumber(style.originX ?? 0);
  const originY = finiteNumber(style.originY ?? 0);
  if (opacity === undefined || originX === undefined || originY === undefined) {
    throw new Error('[Reanimated] A value is not a finite number.');
  }
  return {
    opacity,
    originX,
    originY,
    matrix: transformMatrix(style.transform ?? []),
  };
}

function tableOf(
  samples: ExitSample[],
  animations: StyleProps,
  endProgress: number
): ContentExitTable {
  'worklet';
  const hasOriginX = 'originX' in animations;
  const hasOriginY = 'originY' in animations;
  const hasTransform =
    'transform' in animations &&
    samples.every((sample) => sample.matrix !== undefined);
  if ('transform' in animations && !hasTransform) {
    warnAboutIgnoredKeys(['transform']);
  }
  const hasGeometry = hasTransform || hasOriginX || hasOriginY;
  const values = samples.flatMap((sample) =>
    hasGeometry
      ? [
          sample.opacity,
          sample.originX,
          sample.originY,
          ...(hasTransform ? flatten(sample.matrix!) : IDENTITY_MATRIX),
        ]
      : [sample.opacity]
  );
  return {
    samples: Float64Array.from(values),
    hasGeometry,
    hasOriginX,
    hasOriginY,
    endProgress,
  };
}

function sampleExit(
  layout: LayoutAnimation,
  { moveDuration, declared }: ContentExit,
  intervals: number
): ContentExitTable {
  'worklet';
  const animations = supportedAnimations(layout.animations);
  const animation = withStyleAnimation(animations);
  animation.onStart(
    animation,
    layout.initialValues ?? {},
    0,
    undefined as unknown as StyleLayoutAnimation
  );
  const delay = declared?.delay ?? 0;
  let previousTime = 0;
  const stepTo = (moveTime: number) => {
    const time = exitTime(moveTime, declared, moveDuration);
    // A frame at the delay starts the exit on time.
    if (previousTime < delay && delay < time) {
      animation.onFrame(animation, delay);
    }
    previousTime = time;
    return animation.onFrame(animation, time);
  };
  const samples = [exitSampleOf(animation.current)];
  const step = moveDuration / intervals;
  const sampledEnd = Math.min(moveDuration, MAX_SAMPLED_MOVE_MS);
  const end = declared
    ? Math.min(declaredEndMoveTime(declared, moveDuration), sampledEnd)
    : sampledEnd;
  let finished = false;
  while (!finished && samples.length * step < end) {
    finished = stepTo(samples.length * step);
    samples.push(exitSampleOf(animation.current));
  }
  const endsOnStep = finished;
  if (!endsOnStep) {
    finished = stepTo(end);
    samples.push(exitSampleOf(animation.current));
  }
  if (__DEV__ && !finished && !declared) {
    scheduleOnRN(warnOnce, CUT_EXIT_WARNING);
  }
  return tableOf(
    samples,
    animations,
    endsOnStep ? (samples.length - 1) / intervals : end / moveDuration
  );
}

function trackReads(
  values: ExitAnimationsValues,
  reads: Set<string>
): ExitAnimationsValues {
  'worklet';
  const tracked = {};
  for (const key of Object.keys(values)) {
    Object.defineProperty(tracked, key, {
      enumerable: true,
      get: () => {
        reads.add(key);
        return values[key as keyof ExitAnimationsValues];
      },
    });
  }
  return tracked as ExitAnimationsValues;
}

function readsKey(values: ExitAnimationsValues, reads: Set<string>) {
  'worklet';
  return Array.from(reads)
    .sort()
    .map((key) => `${key}:${values[key as keyof ExitAnimationsValues]}`)
    .join();
}

function sampleContentExit(
  contentExit: ContentExit,
  valuesList: ExitAnimationsValues[]
): ContentExitTables {
  'worklet';
  const { exit, moveDuration } = contentExit;
  if (!(Number.isFinite(moveDuration) && moveDuration > 0)) {
    return {
      intervals: 1,
      tables: [],
      tableOfChild: valuesList.map(() => NO_TABLE),
    };
  }
  const intervals = Math.ceil((moveDuration * SAMPLES_PER_SECOND) / 1000);
  const tables: ContentExitTable[] = [];
  const tableOfChild: number[] = [];
  const tableOfReads = new Map<string, number>();
  const { sharesTables } = contentExit;
  let failed = false;
  for (const values of valuesList) {
    try {
      const reads = new Set<string>();
      const layout = exit(sharesTables ? trackReads(values, reads) : values);
      const key = sharesTables ? readsKey(values, reads) : undefined;
      const sharedTable = key === undefined ? undefined : tableOfReads.get(key);
      if (sharedTable !== undefined) {
        tableOfChild.push(sharedTable);
        continue;
      }
      const table = sampleExit(layout, contentExit, intervals);
      if (key !== undefined) {
        tableOfReads.set(key, tables.length);
      }
      tableOfChild.push(tables.length);
      tables.push(table);
    } catch {
      tableOfChild.push(NO_TABLE);
      failed = true;
    }
  }
  if (failed) {
    logger.error(
      'animateContent: the exiting animation of a child failed. The child keeps its own style.'
    );
  }
  return { intervals, tables, tableOfChild };
}

export function createContentExitTableBuilder(contentExit: ContentExit) {
  return (valuesList: ExitAnimationsValues[]): ContentExitTables => {
    'worklet';
    return sampleContentExit(contentExit, valuesList);
  };
}
