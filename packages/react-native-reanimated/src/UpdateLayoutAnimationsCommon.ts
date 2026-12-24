'use strict';
import type {
  LayoutAnimationFunction,
  LayoutAnimationType,
} from './commonTypes';
import type { ReanimatedKeyframe } from './layoutReanimation/animationBuilder/Keyframe';
import type {
  ProgressSharedTransitionAnimation,
  SharedTransitionContentFade,
} from './layoutReanimation/SharedTransition';

export type UpdateLayoutAnimations = (
  viewTag: number,
  type: LayoutAnimationType,
  config?:
    | ReanimatedKeyframe
    | LayoutAnimationFunction
    | ProgressSharedTransitionAnimation,
  options?: LayoutAnimationUpdateOptions
) => void;

interface LayoutAnimationUpdateOptions {
  frameDriven?: boolean | undefined;
  isUnmounting?: boolean | undefined;
  sharedTransitionTag?: string | undefined;
  sharedTransitionContentFade?: SharedTransitionContentFade | undefined;
  sharedTransitionCallback?: ((finished: boolean) => void) | undefined;
  sharedTransitionFollowsTarget?: boolean | undefined;
}
