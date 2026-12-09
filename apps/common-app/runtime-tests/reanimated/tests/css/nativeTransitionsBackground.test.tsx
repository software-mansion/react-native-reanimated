/*
 * A tool outside the app must send the app to the background when the log has
 * a `CSS-HOLD-BACKGROUND <seconds>` line, and bring it back after that time.
 */
import type { ComponentRef } from 'react';
import React from 'react';
import { AppState, findNodeHandle, TextInput } from 'react-native';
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

function appStateChange(state: 'background' | 'active') {
  return new Promise<void>((resolve) => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === state) {
        subscription.remove();
        resolve();
      }
    });
  });
}

async function backgroundFor(seconds: number) {
  const returned = (async () => {
    await appStateChange('background');
    const backgroundAt = performance.now();
    await appStateChange('active');
    return backgroundAt;
  })();
  console.log(`CSS-HOLD-BACKGROUND ${seconds}`);
  const timedOut = wait(RETURN_TIMEOUT).then(() => NaN);
  return Promise.race([returned, timedOut]);
}

async function holdThroughBackground(form: Form) {
  // A pseudo-selector change plays on the platform only for a property that already played there.
  await render(<FocusableInput opacity={1} />);
  await wait(50);
  await render(<FocusableInput opacity={BASE_OPACITY} />);
  await wait(DURATION + 500);
  const tag = findNodeHandle(inputRef.current) ?? -1;

  inputRef.current?.focus();
  const focusedAt = performance.now();
  await wait(BACKGROUND_AT[form]);
  const before = await sample(tag, 'Opacity');
  const backgroundAt = await backgroundFor(BACKGROUND_SECONDS[form]);
  await wait(1000);
  const held = await sample(tag, 'Opacity');
  const focused = inputRef.current?.isFocused() ?? false;

  inputRef.current?.blur();
  await wait(DURATION + 500);
  const released = await sample(tag, 'Opacity');
  return {
    backgroundAfterMs: backgroundAt - focusedAt,
    focused,
    before,
    held,
    released,
  };
}

describe('CSS transitions on the shared native animation host in the background', () => {
  if (!hasNativeCSSTransitions) {
    return;
  }

  const FORMS: Form[] = ['midTimeline', 'afterEnd'];
  for (const form of FORMS) {
    test(`a held track that goes to the background at ${form} shows its end value on return, and the blur releases it`, async () => {
      if (!(await nativeAnimationHostExists())) {
        return;
      }
      const { backgroundAfterMs, focused, before, held, released } =
        await holdThroughBackground(form);
      console.log(
        `CSS-HOLD-READ ${form} | background after ${backgroundAfterMs} ms | focused ${focused} | playbacks ${playbackIdsOf(before).join()} > ${playbackIdsOf(held).join()} > ${playbackIdsOf(released).join()} | held ${held.presentation[0]} | released ${released.presentation[0]}`
      );
      expect(Number.isNaN(backgroundAfterMs)).toBe(false);
      expect(backgroundAfterMs < DURATION).toBe(form === 'midTimeline');
      expect(focused).toBe(true);
      expect(before.playbacks.length).toBe(1);
      expect(Math.abs(before.presentation[0] - FOCUSED_OPACITY) < 0.05).toBe(
        form === 'afterEnd'
      );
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
