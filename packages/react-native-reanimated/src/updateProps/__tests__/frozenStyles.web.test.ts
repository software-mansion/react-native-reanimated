'use strict';

import { css, makeMutable, withTiming } from '../..';
import type { ShadowNodeWrapper } from '../../commonTypes';
import type { Descriptor } from '../../hook/commonTypes';
import { styleUpdater } from '../../hook/useAnimatedStyleCommon';
import type { ReanimatedHTMLElement } from '../../ReanimatedModule/js-reanimated';
import { _updatePropsJS } from '../../ReanimatedModule/js-reanimated';
import updateProps from '../updateProps';

const shadowNodeWrapper = {} as ShadowNodeWrapper;

describe('updateProps on web', () => {
  test.each([
    ['filter', 'blur(3px)', 'blur(3px)'],
    ['filter', 'dropShadow(1px 2px red)', 'drop-shadow(1px 2px red)'],
    ['boxShadow', '1px 2px 3px red', '1px 2px 3px red'],
    ['boxShadow', '1 2 3 red', '1px 2px 3px red'],
  ] as const)(
    'applies %s from a frozen style (%s)',
    (property, value, expected) => {
      const { banner } = css.create({ banner: { [property]: value } });
      const element: HTMLElement = document.createElement('div');
      const descriptors = {
        value: [{ tag: element as ReanimatedHTMLElement, shadowNodeWrapper }],
      };

      expect(Object.isFrozen(banner)).toBe(true);
      updateProps(descriptors, banner);

      expect(element.style[property]).toBe(expected);
    }
  );

  test('applies filter and box shadow arrays to each view and keeps the inputs', () => {
    const filter = [{ blur: 3 }];
    const boxShadow = [{ offsetX: 1, offsetY: 2, blurRadius: 3, color: 'red' }];
    const updates = { filter, boxShadow };
    const elements: HTMLElement[] = [
      document.createElement('div'),
      document.createElement('div'),
    ];
    const descriptors = {
      value: elements.map((element) => ({
        tag: element as ReanimatedHTMLElement,
        shadowNodeWrapper,
      })),
    };

    updateProps(descriptors, updates);

    for (const element of elements) {
      expect(element.style.filter).toBe('blur(3px)');
      expect(element.style.boxShadow).toBe('1px 2px 3px red');
    }
    expect(updates.filter).toBe(filter);
    expect(updates.boxShadow).toBe(boxShadow);
    expect(filter).toEqual([{ blur: 3 }]);
    expect(boxShadow).toEqual([
      { offsetX: 1, offsetY: 2, blurRadius: 3, color: 'red' },
    ]);
  });

  test('keeps CSS box shadow values in direct updates', () => {
    const element: HTMLElement = document.createElement('div');

    _updatePropsJS(
      { boxShadow: 'var(--shadow)' },
      element as ReanimatedHTMLElement
    );

    expect(element.style.boxShadow).toBe('var(--shadow)');
  });

  test('finishes a box shadow animation after a frozen style', () => {
    const boxShadow = Object.freeze([{ offsetX: 1, offsetY: 2, color: 'red' }]);
    const { banner } = css.create({ banner: { boxShadow } });
    const { element, update } = createAnimatedElement();

    update(() => banner);
    update(() => ({
      boxShadow: [
        { offsetX: withTiming(10, { duration: 0 }), offsetY: 2, color: 'red' },
      ],
    }));

    expect(element.style.boxShadow).toBe('10px 2px red');
    expect(boxShadow).toEqual([{ offsetX: 1, offsetY: 2, color: 'red' }]);
  });

  test('starts the next shadow and filter animations at the previous values', () => {
    jest.useFakeTimers();
    try {
      const { element, update, state } = createAnimatedElement();
      const config = { duration: 32 };
      const animateTo = (target: number) =>
        update(() => ({
          boxShadow: Object.freeze([
            withTiming({ offsetX: target, offsetY: 2, color: 'red' }, config),
          ]),
          filter: Object.freeze([withTiming({ blur: target }, config)]),
        }));

      const readStyles = () => [
        element.style.boxShadow.split(' ')[0],
        element.style.filter,
      ];

      animateTo(10);
      jest.advanceTimersByTime(32);
      expect(state.isAnimationRunning).toBe(false);
      expect(readStyles()).toEqual(['10px', 'blur(10px)']);

      animateTo(20);
      expect(readStyles()).toEqual(['10px', 'blur(10px)']);
      jest.advanceTimersByTime(16);
      expect(readStyles()).toEqual(['15px', 'blur(15px)']);
      jest.advanceTimersByTime(16);
      expect(readStyles()).toEqual(['20px', 'blur(20px)']);
    } finally {
      jest.useRealTimers();
    }
  });
});

function createAnimatedElement() {
  const element: HTMLElement = document.createElement('div');
  const descriptors = makeMutable<Descriptor[]>([
    { tag: element as ReanimatedHTMLElement, shadowNodeWrapper },
  ]);
  const state = {
    last: {},
    animations: {},
    isAnimationRunning: false,
    isAnimationCancelled: false,
  };
  const animationsActive = makeMutable(true);
  const update = (updater: Parameters<typeof styleUpdater>[1]) =>
    styleUpdater(descriptors, updater, state, animationsActive);

  return { element, update, state };
}
