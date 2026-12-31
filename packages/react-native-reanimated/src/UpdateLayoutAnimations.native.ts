'use strict';
import { createSerializable } from 'react-native-worklets';

import type { LayoutAnimationBatchItem } from './commonTypes';
import { configureLayoutAnimationBatch } from './core';
import { initializeLayoutAnimationsManager } from './layoutReanimation/animationsManager';
import type { UpdateLayoutAnimations } from './UpdateLayoutAnimationsCommon';

export const updateLayoutAnimations: UpdateLayoutAnimations = (
  viewTag,
  type,
  config,
  options
) => {
  const contentFade = options?.sharedTransitionContentFade;
  const item: LayoutAnimationBatchItem = {
    viewTag,
    type,
    config: config ? createSerializable(config) : undefined,
    frameDriven: options?.frameDriven,
    sharedTransitionTag: options?.sharedTransitionTag,
    sharedTransitionCallback: options?.sharedTransitionCallback
      ? createSerializable(options.sharedTransitionCallback)
      : undefined,
    sharedTransitionContentFade: contentFade
      ? {
          fadeIn: createSerializable(contentFade.fadeIn),
          fadeOutEnd: contentFade.fadeOutEnd,
        }
      : undefined,
    sharedTransitionFollowsTarget: options?.sharedTransitionFollowsTarget,
  };
  initializeLayoutAnimationsManager();
  configureLayoutAnimationBatch([item]);
};
