import { Extrapolation, interpolate } from 'react-native-reanimated';
import { getRuntimeKind, runOnUISync } from 'react-native-worklets';

import { describe, expect, test } from '../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../ReJest/types';

// Extrapolation set separately for each side, as in the removed
// ExtrapolationExample, run on the UI runtime. Jest checks the same logic in
// interpolate.test.tsx, but only on the JS runtime, and no other runtime test
// calls interpolate with an extrapolation config.

const INPUT = [0, -75];
const CONFIG = {
  extrapolateLeft: Extrapolation.CLAMP,
  extrapolateRight: Extrapolation.EXTEND,
};
const ERROR_PREFIX = '[Reanimated] Unsupported value for "interpolate"';
const UI_RUNTIME_KIND = 2;

describe('interpolate with extrapolation on the UI runtime', () => {
  test.each([
    { value: 50, output: [0, -75], expected: 0 },
    { value: 50, output: [0, 75], expected: 0 },
    { value: -150, output: [0, -75], expected: -150 },
    { value: -150, output: [0, -150], expected: -300 },
    { value: -150, output: [0, 75], expected: 150 },
  ])(
    'clamps on the left and extends on the right: ${value} from [0, -75] to ${output}',
    ({ value, output, expected }) => {
      const [runtimeKind, result] = runOnUISync(() => {
        'worklet';
        return [getRuntimeKind(), interpolate(value, INPUT, output, CONFIG)];
      });

      expect(runtimeKind).toBe(UI_RUNTIME_KIND, ComparisonMode.NUMBER);
      expect(result).toBe(expected, ComparisonMode.NUMBER);
    }
  );

  test('throws for an unsupported mode', () => {
    const message = runOnUISync(() => {
      'worklet';
      try {
        interpolate(50, INPUT, [0, -75], { extrapolateRight: 'wrong' });
        return 'no error';
      } catch (error) {
        return (error as Error).message.slice(0, ERROR_PREFIX.length);
      }
    });

    expect(message).toBe(ERROR_PREFIX);
  });
});
