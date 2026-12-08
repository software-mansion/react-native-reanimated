'use strict';
import type { ViewDescriptorsWrapper } from '../../commonTypes';
import { _updatePropsJS } from '../../ReanimatedModule/js-reanimated';
import updateProps from '../updateProps';

jest.mock('../../ReanimatedModule/js-reanimated', () => ({
  _updatePropsJS: jest.fn(),
}));

const GRADIENT = {
  type: 'linear-gradient',
  direction: 'to right',
  colorStops: [{ color: 'red' }, { color: 'blue' }],
} as const;

describe(updateProps, () => {
  test.each(['backgroundImage', 'experimental_backgroundImage'])(
    'converts %s objects to CSS',
    (key) => {
      const component = {};
      const viewDescriptors = {
        value: [{ tag: component }],
      } as unknown as ViewDescriptorsWrapper;

      updateProps(viewDescriptors, { [key]: [GRADIENT] });

      expect(_updatePropsJS).toHaveBeenCalledWith(
        { [key]: 'linear-gradient(to right, red, blue)' },
        component,
        undefined
      );
    }
  );
});
