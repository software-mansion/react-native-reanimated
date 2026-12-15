'use strict';
import { createSerializable } from 'react-native-worklets';

import type { LayoutAnimationBatchItem } from './commonTypes';
import { configureLayoutAnimationBatch } from './core';
import { initializeLayoutAnimationsManager } from './layoutReanimation/animationsManager';
import type { UpdateLayoutAnimations } from './UpdateLayoutAnimationsCommon';

function createUpdateManager() {
  const animations: LayoutAnimationBatchItem[] = [];
  // When a stack is rerendered we reconfigure all the shared elements.
  // To do that we want them to appear in our batch in the correct order,
  // so we defer some of the updates to appear at the end of the batch.
  const deferredAnimations: LayoutAnimationBatchItem[] = [];

  return {
    update(batchItem: LayoutAnimationBatchItem, isUnmounting?: boolean) {
      initializeLayoutAnimationsManager();
      if (isUnmounting) {
        deferredAnimations.push(batchItem);
      } else {
        animations.push(batchItem);
      }
      if (animations.length + deferredAnimations.length === 1) {
        this.flush();
      }
    },
    flush(this: void) {
      const batch = animations.concat(deferredAnimations);
      animations.length = 0;
      deferredAnimations.length = 0;
      configureLayoutAnimationBatch(batch);
    },
  };
}

const updateLayoutAnimationsManager = createUpdateManager();

export const updateLayoutAnimations: UpdateLayoutAnimations = (
  viewTag,
  type,
  config,
  options
) => {
  const contentFade = options?.sharedTransitionContentFade;
  updateLayoutAnimationsManager.update(
    {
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
    },
    options?.isUnmounting
  );
};
