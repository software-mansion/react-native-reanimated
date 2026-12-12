'use strict';
import type { StyleProps, ViewDescriptorsWrapper } from '../../commonTypes';
import updateProps from '../updateProps';

const GRADIENT = {
  type: 'linear-gradient',
  direction: 'to right',
  colorStops: [{ color: 'red' }, { color: 'blue' }],
} as const;
const GRADIENT_CSS = 'linear-gradient(to right, red, blue)';
const LEGACY_KEY = 'experimental_backgroundImage';

describe(updateProps, () => {
  let component: HTMLElement & { previousStyle?: StyleProps };
  let viewDescriptors: ViewDescriptorsWrapper;

  beforeEach(() => {
    component = document.createElement('div');
    viewDescriptors = {
      value: [{ tag: component }],
    } as unknown as ViewDescriptorsWrapper;
  });

  test.each([null, undefined])(
    'clears the previous DOM image with %p',
    (value) => {
      updateProps(viewDescriptors, { backgroundImage: 'url("test.png")' });
      expect(component.style.backgroundImage).toContain('test.png');
      updateProps(viewDescriptors, {
        backgroundImage: value,
        [LEGACY_KEY]: [GRADIENT],
      });
      expect(component.style.backgroundImage).toBe('');
    }
  );

  test('leaves the style object from the updater intact', () => {
    const updates = Object.freeze({ [LEGACY_KEY]: [GRADIENT] });
    updateProps(viewDescriptors, updates);
    expect(component.previousStyle).toEqual({ backgroundImage: GRADIENT_CSS });
  });

  test.each([
    [{ backgroundImage: [GRADIENT] }, { backgroundImage: GRADIENT_CSS }],
    [{ [LEGACY_KEY]: [GRADIENT] }, { backgroundImage: GRADIENT_CSS }],
    [
      { backgroundImage: [GRADIENT], [LEGACY_KEY]: 'none' },
      { backgroundImage: GRADIENT_CSS },
    ],
    [
      { backgroundImage: null, [LEGACY_KEY]: [GRADIENT] },
      { backgroundImage: null },
    ],
    [
      { backgroundImage: undefined, [LEGACY_KEY]: [GRADIENT] },
      { backgroundImage: undefined },
    ],
    [
      { backgroundImage: undefined, opacity: 0.5 },
      { backgroundImage: undefined, opacity: 0.5 },
    ],
  ])('converts %p to %p', (updates, expected) => {
    updateProps(viewDescriptors, { ...updates });

    expect(component.previousStyle).toStrictEqual(expected);
  });
});
