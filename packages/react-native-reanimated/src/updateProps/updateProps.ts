'use strict';

import { processBoxShadowWeb, processFilterWeb } from '../common/web';
import type { StyleProps, ViewDescriptorsWrapper } from '../commonTypes';
import type { PropUpdates } from '../createAnimatedComponent/commonTypes';
import type { ReanimatedHTMLElement } from '../ReanimatedModule/js-reanimated';
import {
  _releasePropsJS,
  _updatePropsJS,
  _writeStaticStyleJS,
} from '../ReanimatedModule/js-reanimated';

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

export const updatePropsOnUI = updateProps;

function processStyleWeb(style: StyleProps): PropUpdates {
  const processed: PropUpdates = { ...style };
  if (processed.boxShadow != null) {
    processed.boxShadow = processBoxShadowWeb(processed.boxShadow);
  }
  if (processed.filter != null) {
    processed.filter = processFilterWeb(processed.filter);
  }
  return processed;
}

export function writeStaticStyle(
  viewDescriptors: ViewDescriptorsWrapper,
  releasedKeys: string[],
  replacements: StyleProps | null,
  staticStyle: StyleProps
) {
  const processedStyle = processStyleWeb(staticStyle);
  const processedReplacements: PropUpdates = {};
  for (const key in replacements) {
    processedReplacements[key] = processedStyle[key];
  }
  viewDescriptors.value?.forEach((viewDescriptor) => {
    _writeStaticStyleJS(
      releasedKeys,
      processedReplacements,
      processedStyle,
      viewDescriptor.tag as ReanimatedHTMLElement
    );
  });
}

export function releaseProps(
  viewDescriptors: ViewDescriptorsWrapper,
  keys: string[]
) {
  viewDescriptors.value?.forEach((viewDescriptor) => {
    _releasePropsJS(keys, viewDescriptor.tag as ReanimatedHTMLElement);
  });
}
