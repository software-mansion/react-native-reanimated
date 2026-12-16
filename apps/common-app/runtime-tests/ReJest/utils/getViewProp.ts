import type { ShadowNodeWrapper } from 'react-native-reanimated/lib/typescript/commonTypes';

import type { ComponentRef } from '../types';

export const { getViewProp } =
  require('react-native-reanimated/src/testUtils/getViewProp') as {
    getViewProp: <T>(
      viewTag: number,
      propName: string,
      component?: unknown
    ) => Promise<T>;
  };

export const { getShadowNodeWrapperFromRef } =
  require('react-native-reanimated/src/fabricUtils') as {
    getShadowNodeWrapperFromRef: (
      ref: NonNullable<ComponentRef['current']>
    ) => ShadowNodeWrapper;
  };
