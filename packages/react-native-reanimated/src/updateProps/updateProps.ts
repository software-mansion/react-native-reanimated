'use strict';

import { processBoxShadowWeb, processFilterWeb } from '../common/web';
import type { ViewDescriptorsWrapper } from '../commonTypes';
import type { PropUpdates } from '../createAnimatedComponent/commonTypes';
import type { ReanimatedHTMLElement } from '../ReanimatedModule/js-reanimated';
import { _updatePropsJS } from '../ReanimatedModule/js-reanimated';
import type { DrivingState } from './omitAnimatedKeys';
import { omitAnimatedKeys } from './omitAnimatedKeys';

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
    _updatePropsJS(updates, component, isAnimatedProps);
  });
};

export default updateProps;

export function updatePropsOnUI(
  viewDescriptors: ViewDescriptorsWrapper,
  updates: PropUpdates,
  isAnimatedProps = false,
  animatedStates: DrivingState[] = []
) {
  const staticUpdates = omitAnimatedKeys(updates, animatedStates);
  if (staticUpdates) {
    updateProps(viewDescriptors, staticUpdates, isAnimatedProps);
  }
}
