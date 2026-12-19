import { interpolate } from '../packages/react-native-reanimated/src/interpolation';

let checked = false;
let forward = 0;
let backward = 0;

export function reverse(
  x: -1 | 0 | 1 | 2 | 3 | 4 | 5,
  first: 0 | 2,
  middle: 0 | 2,
  last: 0 | 2,
  mode: 'extend' | 'clamp' | 'identity'
) {
  if (checked) return;
  forward = interpolate(x, [0, 2, 4], [last, middle, first], mode);
  backward = interpolate(x, [4, 2, 0], [first, middle, last], mode);
  checked = true;
}

export function reversingBothRangesPreservesMapping() {
  return forward === backward;
}
