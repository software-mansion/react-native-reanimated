import { useCallback, useEffect } from 'react';
import { View } from 'react-native';
import {
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';

import {
  describe,
  expectEventually,
  getSharedValue,
  registerValue,
  render,
  test,
} from '../../../../ReJest/RuntimeTestsApi';
import { ComparisonMode } from '../../../../ReJest/types';

// Guards #9642 (fixed in #9644). The derived value is declared before the
// reaction, so its mapper runs first and the reaction's write dirties it again.

const DERIVED_NAME = 'DERIVED_WRITTEN_BY_REACTION';
const FACTOR = 10;
const INITIAL_RAW = 0;
const NOT_WRITTEN = -1;
const RAW_WRITES = [1, 2];

let writeRaw: ((raw: number) => void) | null = null;

function pressWriteRaw(raw: number) {
  if (!writeRaw) {
    throw new Error('Write control was not set');
  }
  writeRaw(raw);
}

function useWriteControl(control: (raw: number) => void) {
  useEffect(() => {
    writeRaw = control;
    return () => {
      writeRaw = null;
    };
  }, [control]);
}

function ModifiedObject() {
  const state = useSharedValue({ raw: INITIAL_RAW, computed: NOT_WRITTEN });
  const derived = useDerivedValue(() => state.value.computed);
  registerValue(DERIVED_NAME, derived);

  useAnimatedReaction(
    () => state.value.raw,
    (raw, previousRaw) => {
      if (raw !== previousRaw) {
        state.modify((current) => {
          'worklet';
          current.computed = raw * FACTOR;
          return current;
        });
      }
    }
  );

  useWriteControl(
    useCallback(
      (raw: number) => {
        state.modify((current) => {
          'worklet';
          current.raw = raw;
          return current;
        });
      },
      [state]
    )
  );

  return <View />;
}

function AssignedValue() {
  const raw = useSharedValue(INITIAL_RAW);
  const computed = useSharedValue(NOT_WRITTEN);
  const derived = useDerivedValue(() => computed.value);
  registerValue(DERIVED_NAME, derived);

  useAnimatedReaction(
    () => raw.value,
    (current) => {
      computed.value = current * FACTOR;
    }
  );

  useWriteControl(
    useCallback(
      (next: number) => {
        raw.value = next;
      },
      [raw]
    )
  );

  return <View />;
}

describe('useDerivedValue declared before a reaction that writes its input', () => {
  test.each([
    {
      description: 'with modify() on a shared object',
      Scenario: ModifiedObject,
    },
    {
      description: 'by assignment to another shared value',
      Scenario: AssignedValue,
    },
  ])('follows every write made ${description}', async ({ Scenario }) => {
    const derived = () => getSharedValue<number>(DERIVED_NAME);

    await render(<Scenario />);
    await expectEventually(derived).toBe(
      INITIAL_RAW * FACTOR,
      ComparisonMode.NUMBER
    );

    for (const raw of RAW_WRITES) {
      pressWriteRaw(raw);
      await expectEventually(derived).toBe(raw * FACTOR, ComparisonMode.NUMBER);
    }
  });
});
