import { interpolate } from '../packages/react-native-reanimated/src/interpolation';

const values = [-1, 0, 1, 0.1, 0.9, 1e20];
let checked = false;
let exact = true;

export function atEdge(
  x: 0 | 1,
  start: 0 | 1 | 2 | 3 | 4 | 5,
  end: 0 | 1 | 2 | 3 | 4 | 5,
  mode: 'extend' | 'clamp' | 'identity'
) {
  if (checked) return;
  const output = [values[start], values[end]];
  exact =
    interpolate(x, [0, 1], output, mode) === output[x] &&
    interpolate(x, [1, 0], output, mode) === output[1 - x] &&
    interpolate(x, [0, 0], output, mode) === output[0];
  checked = true;
}

export function endpointIsExact() {
  return exact;
}
