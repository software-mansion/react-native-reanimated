'use strict';
import type { InternalHostInstance } from '../commonTypes';
import { ReanimatedModule } from '../ReanimatedModule';

export function getViewProp<T>(
  viewTag: number,
  propName: string,
  component?: InternalHostInstance | null
): Promise<T> {
  if (!component) {
    throw new Error(
      '[Reanimated] Function `getViewProp` requires a component to be passed as an argument on Fabric.'
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-misused-promises
  return new Promise((resolve, reject) => {
    return ReanimatedModule.getViewProp(
      viewTag,
      propName,
      component,
      (result: T) => {
        if (typeof result === 'string' && result.slice(0, 6) === 'error:') {
          // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          reject(result);
        } else {
          resolve(result);
        }
      }
    );
  });
}
