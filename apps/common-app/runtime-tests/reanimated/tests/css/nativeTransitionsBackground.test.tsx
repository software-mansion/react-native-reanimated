import type { ComponentRef } from 'react';
import React from 'react';
import { AppState, findNodeHandle, Platform, TextInput } from 'react-native';
import { createAnimatedComponent } from 'react-native-reanimated';

import {
  describe,
  expect,
  render,
  test,
  wait,
} from '../../../ReJest/RuntimeTestsApi';
import {
  hasNativeCSSTransitions,
  nativeAnimationHostExists,
  playbackIdsOf,
  sample,
} from '../nativeAnimationObservation';

type Form = 'midTimeline' | 'afterEnd';

const AnimatedTextInput = createAnimatedComponent(TextInput);
const DURATION = 6000;
const BASE_OPACITY = 0.9;
const FOCUSED_OPACITY = 0.2;
const BACKGROUND_AT: Record<Form, number> = {
  midTimeline: DURATION / 2,
  afterEnd: DURATION + 1000,
};
const BACKGROUND_SECONDS: Record<Form, number> = {
  midTimeline: 5,
  afterEnd: 3,
};
const RETURN_TIMEOUT = 30_000;

const inputRef = React.createRef<ComponentRef<typeof TextInput>>();

describe('CSS transitions in the background on iOS', () => {
  if (Platform.OS !== 'ios' || !hasNativeCSSTransitions) {
    return;
  }

  for (const form of ['midTimeline', 'afterEnd'] as const) {
    test(`focus holds the opacity through the background at ${form} and blur releases it`, async () => {
      expect(await nativeAnimationHostExists()).toBe(true);
      const {
        before,
        held,
        released,
        focused,
        backgroundAfterMs,
        returnedAfterMs,
        awayMs,
      } = await holdThroughBackground(form);
      console.log(
        `CSS-HOLD-READ ${form} | ${JSON.stringify({
          backgroundAfterMs,
          returnedAfterMs,
          awayMs,
          focused,
          ids: [before, held, released].map(playbackIdsOf),
          opacity: [before, held, released].map(
            (point) => point.presentation[0]
          ),
        })}`
      );
      expect(backgroundAfterMs < DURATION).toBe(form === 'midTimeline');
      expect(returnedAfterMs >= DURATION).toBe(true);
      expect(awayMs > 0).toBe(true);
      expect(focused).toBe(true);
      expect(before.playbacks.length).toBe(1);
      if (form === 'midTimeline') {
        expect(before.presentation[0]).toBeWithinRange(
          FOCUSED_OPACITY + 0.05,
          BASE_OPACITY - 0.05
        );
      } else {
        expect(before.presentation[0]).toBeWithinRange(
          FOCUSED_OPACITY - 0.05,
          FOCUSED_OPACITY + 0.05
        );
      }
      expect(playbackIdsOf(held).join()).toBe(playbackIdsOf(before).join());
      expect(held.presentation[0]).toBeWithinRange(
        FOCUSED_OPACITY - 0.05,
        FOCUSED_OPACITY + 0.05
      );
      expect(released.playbacks.length).toBe(0);
      expect(released.presentation[0]).toBeWithinRange(
        BASE_OPACITY - 0.05,
        BASE_OPACITY + 0.05
      );
    });
  }
});

async function holdThroughBackground(form: Form) {
  // Focus needs an opacity transition on this view first.
  await render(<FocusableInput opacity={1} />);
  await wait(50);
  await render(<FocusableInput opacity={BASE_OPACITY} />);
  await wait(DURATION + 500);
  const tag = findNodeHandle(inputRef.current) ?? -1;

  inputRef.current?.focus();
  const focusedAt = performance.now();
  await wait(BACKGROUND_AT[form]);
  const before = await sample(tag, 'Opacity');
  const { backgroundAt, activeAt } = await backgroundFor(
    BACKGROUND_SECONDS[form]
  );
  await wait(1000);
  const held = await sample(tag, 'Opacity');
  const focused = inputRef.current?.isFocused() ?? false;

  inputRef.current?.blur();
  await wait(DURATION + 500);
  const released = await sample(tag, 'Opacity');
  return {
    awayMs: activeAt - backgroundAt,
    returnedAfterMs: activeAt - focusedAt,
    backgroundAfterMs: backgroundAt - focusedAt,
    focused,
    before,
    held,
    released,
  };
}

function FocusableInput({ opacity }: { opacity: number }) {
  return (
    <AnimatedTextInput
      ref={inputRef}
      caretHidden
      style={{
        width: 40,
        height: 40,
        backgroundColor: 'magenta',
        opacity: { default: opacity, ':focus': FOCUSED_OPACITY },
        transitionProperty: 'opacity',
        transitionDuration: DURATION,
        transitionTimingFunction: 'linear',
      }}
    />
  );
}

function backgroundFor(seconds: number) {
  return new Promise<{ backgroundAt: number; activeAt: number }>(
    (resolve, reject) => {
      let backgroundAt: number | undefined;
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'background') {
          backgroundAt ??= performance.now();
        } else if (state === 'active' && backgroundAt !== undefined) {
          clearTimeout(timeout);
          subscription.remove();
          resolve({ backgroundAt, activeAt: performance.now() });
        }
      });
      const timeout = setTimeout(() => {
        subscription.remove();
        reject(
          new Error('The app did not enter the background and return in time.')
        );
      }, RETURN_TIMEOUT);
      console.log(`CSS-HOLD-BACKGROUND ${seconds}`);
    }
  );
}
