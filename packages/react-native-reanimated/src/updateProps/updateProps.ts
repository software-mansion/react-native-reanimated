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

const LEGACY_BACKGROUND_IMAGE_KEY = 'experimental_backgroundImage';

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
    if (LEGACY_BACKGROUND_IMAGE_KEY in updates) {
      if (!('backgroundImage' in updates)) {
        updates.backgroundImage = updates[LEGACY_BACKGROUND_IMAGE_KEY];
      }
      delete updates[LEGACY_BACKGROUND_IMAGE_KEY];
    }
    if (updates.backgroundImage != null) {
      updates.backgroundImage = processBackgroundImageWeb(
        updates.backgroundImage
      );
    }
    _updatePropsJS(updates, component, isAnimatedProps);
  });
};

export default updateProps;
