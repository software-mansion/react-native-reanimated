import React, { useState } from 'react';
import { Easing } from 'react-native-reanimated';

import { ContentDemo, DemoContentAnimation } from './kit/ContentDemo';
import { PanelRow, PanelSlider, PanelSwitch } from './kit/controls';
import { DEFAULT_DURATION } from './kit/flight';

const FADE_IN_EASING = Easing.out(Easing.quad);

export default function FadeContentDemo({ width }: { width?: number }) {
  const [fadeContent, setFadeContent] = useState(true);
  const [fadeOutEnd, setFadeOutEnd] = useState(1);
  const [fadeInDuration, setFadeInDuration] = useState(DEFAULT_DURATION / 2);

  const settings = (
    <>
      <PanelRow
        title="fadeContent()"
        accessory={
          <PanelSwitch
            label="fadeContent()"
            value={fadeContent}
            onChange={setFadeContent}
          />
        }
      />
      <PanelRow title="fadeOut.end" hint={fadeOutEnd.toFixed(2)}>
        <PanelSlider
          label="fadeOut.end"
          value={fadeOutEnd}
          min={0.1}
          max={1}
          step={0.05}
          onChange={setFadeOutEnd}
          disabled={!fadeContent}
        />
      </PanelRow>
      <PanelRow title="fadeIn.duration" hint={`${fadeInDuration} ms`}>
        <PanelSlider
          label="fadeIn.duration"
          value={fadeInDuration}
          min={0}
          max={1000}
          step={50}
          onChange={setFadeInDuration}
          disabled={!fadeContent}
        />
      </PanelRow>
    </>
  );

  return (
    <ContentDemo
      width={width}
      settings={settings}
      code={
        fadeContent
          ? `SharedTransition.fadeContent({\n  fadeOut: { end: ${fadeOutEnd} },\n  fadeIn: { duration: ${fadeInDuration} },\n})`
          : 'SharedTransition'
      }
      contentAnimation={
        fadeContent ? fadeContentAnimation(fadeOutEnd, fadeInDuration) : null
      }
    />
  );
}

function fadeContentAnimation(
  fadeOutEnd: number,
  fadeInDuration: number
): DemoContentAnimation {
  return {
    exitEnd: fadeOutEnd,
    exiting: (moveProgress) => {
      'worklet';
      return { opacity: Math.max(0, 1 - moveProgress / fadeOutEnd) };
    },
    entering: {
      duration: fadeInDuration,
      style: (progress) => {
        'worklet';
        return { opacity: FADE_IN_EASING(progress) };
      },
    },
  };
}
