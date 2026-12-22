'use strict';

import { processBoxShadowWeb, processFilterWeb } from '../common/web';
import type { ViewDescriptorsWrapper } from '../commonTypes';
import type { PropUpdates } from '../createAnimatedComponent/commonTypes';
import type { ReanimatedHTMLElement } from '../ReanimatedModule/js-reanimated';
import { _updatePropsJS } from '../ReanimatedModule/js-reanimated';

const updateProps: (
  viewDescriptors: ViewDescriptorsWrapper,
  updates: PropUpdates,
  isAnimatedProps?: boolean
) => void = (viewDescriptors, updates, isAnimatedProps) => {
  'worklet';
  const descriptors = viewDescriptors.value;
  if (!descriptors?.length) {
    return;
  }

  const { boxShadow, filter } = updates;
  const resolvedBoxShadow =
    boxShadow == null ? undefined : processBoxShadowWeb(boxShadow);
  const resolvedFilter = filter == null ? undefined : processFilterWeb(filter);

  descriptors.forEach((viewDescriptor) => {
    const component = viewDescriptor.tag as ReanimatedHTMLElement;
    _updatePropsJS(
      updates,
      component,
      isAnimatedProps,
      resolvedBoxShadow,
      resolvedFilter
    );
  });
};

export default updateProps;

export const updatePropsOnUI = updateProps;
