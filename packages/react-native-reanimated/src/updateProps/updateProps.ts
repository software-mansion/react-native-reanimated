'use strict';

import {
  processBackgroundImageWeb,
  processBoxShadowWeb,
  processFilterWeb,
} from '../common/web';
import type { ViewDescriptorsWrapper } from '../commonTypes';
import type { PropUpdates } from '../createAnimatedComponent/commonTypes';
import type { ReanimatedHTMLElement } from '../ReanimatedModule/js-reanimated';
import { _updatePropsJS } from '../ReanimatedModule/js-reanimated';

const BACKGROUND_IMAGE_KEYS = [
  'backgroundImage',
  'experimental_backgroundImage',
] as const;

const updateProps: (
  viewDescriptors: ViewDescriptorsWrapper,
  updates: PropUpdates,
  isAnimatedProps?: boolean
) => void = (viewDescriptors, updates, isAnimatedProps) => {
  'worklet';
  viewDescriptors.value?.forEach((viewDescriptor) => {
    const component = viewDescriptor.tag as ReanimatedHTMLElement;
    if ('boxShadow' in updates) {
      updates.boxShadow = processBoxShadowWeb(updates.boxShadow);
    }
    if ('filter' in updates) {
      updates.filter = processFilterWeb(updates.filter);
    }
    for (const key of BACKGROUND_IMAGE_KEYS) {
      if (key in updates) {
        updates[key] = processBackgroundImageWeb(updates[key]);
      }
    }
    _updatePropsJS(updates, component, isAnimatedProps);
  });
};

export default updateProps;
