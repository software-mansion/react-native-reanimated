import { describe, expect, test } from 'tstyche';

import {
  isMainRuntime,
  isRNRuntime,
  runOnMainSync,
  runOnRNSync,
  RuntimeKind,
  scheduleOnMain,
  scheduleOnRN,
} from '..';

describe('deprecated React Native Runtime aliases', () => {
  test('keep the types of the Main Runtime APIs', () => {
    expect(scheduleOnRN).type.toBe<typeof scheduleOnMain>();
    expect(runOnRNSync).type.toBe<typeof runOnMainSync>();
    expect(isRNRuntime).type.toBe<typeof isMainRuntime>();
    expect(RuntimeKind.ReactNative).type.toBe<RuntimeKind.Main>();
  });
});
