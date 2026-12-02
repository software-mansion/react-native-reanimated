import React, { useState } from 'react';
import { Easing } from 'react-native-reanimated';

import { ContentDemo, DemoContentAnimation } from './kit/ContentDemo';
import { Dropdown, PanelRow, PanelSwitch } from './kit/controls';
import { ContentStyle, DEFAULT_DURATION } from './kit/flight';
import { SCREEN_WIDTH } from './kit/Phone';

const PRESET_EASING = Easing.inOut(Easing.quad);
const DEFAULT_FADE_IN_EASING = Easing.out(Easing.quad);

interface Preset {
  code: string | null;
  label: string;
  style: ContentStyle;
}

interface EnteringPreset extends Preset {
  duration: number;
}

type ExitingPreset = Preset &
  ({ fitsMove: true } | { fitsMove: false; duration: number });

const ENTERING_PRESETS = {
  fade: {
    code: null,
    label: 'fade (default)',
    duration: DEFAULT_DURATION / 2,
    style: (progress) => {
      'worklet';
      return { opacity: DEFAULT_FADE_IN_EASING(progress), transform: [] };
    },
  },
  fadeInDown: {
    code: 'FadeInDown',
    label: 'FadeInDown',
    duration: 300,
    style: (progress) => {
      'worklet';
      const eased = PRESET_EASING(progress);
      return { opacity: eased, transform: [{ translateY: 25 * (1 - eased) }] };
    },
  },
  zoomIn: {
    code: 'ZoomIn',
    label: 'ZoomIn',
    duration: 300,
    style: (progress) => {
      'worklet';
      return { opacity: 1, transform: [{ scale: PRESET_EASING(progress) }] };
    },
  },
} satisfies Record<string, EnteringPreset>;

const EXITING_PRESETS = {
  fade: {
    code: null,
    label: 'fade (default)',
    fitsMove: true,
    style: (progress) => {
      'worklet';
      return { opacity: 1 - progress, transform: [] };
    },
  },
  zoomOut: {
    code: 'ZoomOut',
    label: 'ZoomOut',
    fitsMove: true,
    style: (progress) => {
      'worklet';
      return {
        opacity: 1,
        transform: [{ scale: 1 - PRESET_EASING(progress) }],
      };
    },
  },
  slideOutLeft: {
    code: 'SlideOutLeft',
    label: 'SlideOutLeft',
    fitsMove: true,
    style: (progress) => {
      'worklet';
      return {
        opacity: 1,
        transform: [{ translateX: -SCREEN_WIDTH * PRESET_EASING(progress) }],
      };
    },
  },
  shortFadeOut: {
    code: 'FadeOut.duration(150)',
    label: 'FadeOut.duration(150)',
    fitsMove: false,
    duration: 150,
    style: (progress) => {
      'worklet';
      return { opacity: 1 - PRESET_EASING(progress), transform: [] };
    },
  },
} satisfies Record<string, ExitingPreset>;

type EnteringName = keyof typeof ENTERING_PRESETS;
type ExitingName = keyof typeof EXITING_PRESETS;

export default function AnimateContentDemo({ width }: { width?: number }) {
  const [animateContent, setAnimateContent] = useState(true);
  const [enteringName, setEnteringName] = useState<EnteringName>('fadeInDown');
  const [exitingName, setExitingName] = useState<ExitingName>('zoomOut');
  const entering: EnteringPreset = ENTERING_PRESETS[enteringName];
  const exiting: ExitingPreset = EXITING_PRESETS[exitingName];

  const settings = (
    <>
      <PanelRow
        title="animateContent()"
        accessory={
          <PanelSwitch
            label="animateContent()"
            value={animateContent}
            onChange={setAnimateContent}
          />
        }
      />
      <PanelRow title="entering" hint={`${entering.duration} ms`}>
        <Dropdown
          label="entering"
          value={enteringName}
          options={presetOptions(ENTERING_PRESETS)}
          onChange={setEnteringName}
          disabled={!animateContent}
        />
      </PanelRow>
      <PanelRow title="exiting" hint={exitingHint(exiting)}>
        <Dropdown
          label="exiting"
          value={exitingName}
          options={presetOptions(EXITING_PRESETS)}
          onChange={setExitingName}
          disabled={!animateContent}
        />
      </PanelRow>
    </>
  );

  return (
    <ContentDemo
      width={width}
      settings={settings}
      code={
        animateContent
          ? animateContentCode(entering, exiting)
          : 'SharedTransition'
      }
      contentAnimation={
        animateContent ? contentAnimationOf(entering, exiting) : null
      }
    />
  );
}

function presetOptions<T extends string>(presets: Record<T, Preset>) {
  return (Object.keys(presets) as T[]).map((value) => ({
    value,
    label: presets[value].label,
  }));
}

function exitingHint(exiting: ExitingPreset) {
  return exiting.fitsMove
    ? 'ends with the move'
    : `ends at ${Math.round((exitingDuration(exiting) / DEFAULT_DURATION) * 100)}% of the move`;
}

function exitingDuration(exiting: ExitingPreset) {
  return exiting.fitsMove === false ? exiting.duration : DEFAULT_DURATION;
}

function animateContentCode(entering: Preset, exiting: Preset) {
  const fields = [
    entering.code && `  entering: ${entering.code},`,
    exiting.code && `  exiting: ${exiting.code},`,
  ].filter(Boolean);
  return fields.length === 0
    ? 'SharedTransition.animateContent()'
    : `SharedTransition.animateContent({\n${fields.join('\n')}\n})`;
}

function contentAnimationOf(
  entering: EnteringPreset,
  exiting: ExitingPreset
): DemoContentAnimation {
  const duration = exitingDuration(exiting);
  return {
    exitEnd: Math.min(1, duration / DEFAULT_DURATION),
    exiting: (moveProgress) => {
      'worklet';
      const exitTime = moveProgress * DEFAULT_DURATION;
      return exiting.style(Math.min(1, exitTime / duration));
    },
    entering: { duration: entering.duration, style: entering.style },
  };
}
