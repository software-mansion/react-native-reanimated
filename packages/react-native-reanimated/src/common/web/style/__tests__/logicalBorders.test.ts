'use strict';
import { PROPERTIES_CONFIG } from '../config';
import { createWebPropsBuilder } from '../propsBuilder';

describe('logical border props on web', () => {
  const builder = createWebPropsBuilder(PROPERTIES_CONFIG);

  test.each([
    ['borderBlockWidth', 'border-block-width'],
    ['borderBlockStartWidth', 'border-block-start-width'],
    ['borderBlockEndWidth', 'border-block-end-width'],
    ['borderInlineWidth', 'border-inline-width'],
    ['borderInlineStartWidth', 'border-inline-start-width'],
    ['borderInlineEndWidth', 'border-inline-end-width'],
  ])('converts %p to %p in pixels', (prop, cssProp) => {
    expect(builder.build({ [prop]: 4 })).toBe(`${cssProp}: 4px`);
  });

  test.each([
    ['borderInlineColor', 'border-inline-color'],
    ['borderInlineStartColor', 'border-inline-start-color'],
    ['borderInlineEndColor', 'border-inline-end-color'],
  ])('passes %p through as %p', (prop, cssProp) => {
    expect(builder.build({ [prop]: 'red' })).toBe(`${cssProp}: red`);
  });
});
