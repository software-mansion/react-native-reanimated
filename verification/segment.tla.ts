import { interpolate } from '../packages/react-native-reanimated/src/interpolation';

let sample: number[] = [];
let actual = 0;
let expected = 0;

export function map(
  x: -1 | 0 | 1 | 2 | 3,
  decreasing: boolean,
  start: 0 | 2,
  end: 0 | 2,
  left: 'clamp' | 'identity' | 'extend',
  right: 'clamp' | 'identity' | 'extend'
) {
  if (sample.length) return;
  const input = decreasing ? [2, 0] : [0, 2];
  sample = [x, ...input, start, end];
  actual = interpolate(x, input, [start, end], {
    extrapolateLeft: left,
    extrapolateRight: right,
  });
  const position = decreasing ? 2 - x : x;
  if (position < 0 && left === 'identity') expected = x;
  else if (position > 2 && right === 'identity') expected = x;
  else if (position < 0 && left === 'clamp') expected = start;
  else if (position > 2 && right === 'clamp') expected = end;
  else expected = ((2 - position) * start + position * end) / 2;
}

export function mapsSegment() {
  return actual === expected;
}
