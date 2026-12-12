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
  const views = viewDescriptors.value;
  if (!views?.length) {
    return;
  }
  const hasLegacyImage = LEGACY_BACKGROUND_IMAGE_KEY in updates;
  if (
    updates.boxShadow != null ||
    updates.filter != null ||
    hasLegacyImage ||
    updates.backgroundImage != null
  ) {
    updates = { ...updates };
    if (updates.boxShadow != null) {
      updates.boxShadow = processBoxShadowWeb(updates.boxShadow);
    }
    if (updates.filter != null) {
      updates.filter = processFilterWeb(updates.filter);
    }
    if (hasLegacyImage) {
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
  }
  views.forEach((viewDescriptor) => {
    const component = viewDescriptor.tag as ReanimatedHTMLElement;
    _updatePropsJS(updates, component, isAnimatedProps);
  });
};

export default updateProps;
