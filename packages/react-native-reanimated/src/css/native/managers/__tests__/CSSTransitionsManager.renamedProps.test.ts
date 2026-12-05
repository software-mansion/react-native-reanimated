'use strict';
import type { ShadowNodeWrapper } from '../../../../commonTypes';
import { stylePropsBuilder } from '../../../../common/style/propsBuilder';
import { runCSSTransition } from '../../proxy';
import CSSTransitionsManager from '../CSSTransitionsManager';

jest.mock('../../proxy.ts', () => ({
  unregisterCSSTransition: jest.fn(),
  runCSSTransition: jest.fn(),
}));

// Mirrors CSSManager: builds the props and records each output's source key.
function build(style: Record<string, unknown>) {
  const sourceKeys: Record<string, string> = {};
  const built = stylePropsBuilder.build(style, { sourceKeys });
  return { built, sourceKeys };
}

describe('CSSTransitionsManager with renamed or expanded props', () => {
  const shadowNodeWrapper = {} as ShadowNodeWrapper;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  function run(
    transitionProperty: string,
    before: Record<string, unknown>,
    after: Record<string, unknown>
  ) {
    const manager = new CSSTransitionsManager(shadowNodeWrapper, 1);
    const transition = { transitionProperty, transitionDuration: '300ms' };
    const first = build(before);
    manager.update(transition, first.built, 0, first.sourceKeys);
    const second = build(after);
    manager.update(transition, second.built, 0, second.sourceKeys);
  }

  test('triggers for rowGap and columnGap when listed as gap', () => {
    run('gap', { gap: 0 }, { gap: 10 });

    expect(runCSSTransition).toHaveBeenCalledTimes(1);
    const config = (runCSSTransition as jest.Mock).mock.calls[0][1];
    expect(Object.keys(config).sort()).toEqual(['columnGap', 'rowGap']);
    expect(config.rowGap.value).toEqual([0, 10]);
    expect(config.rowGap.duration).toBe(300);
  });

  test('triggers for resizeMode when transitionProperty is objectFit', () => {
    run('objectFit', { objectFit: 'cover' }, { objectFit: 'contain' });

    expect(runCSSTransition).toHaveBeenCalledTimes(1);
    const config = (runCSSTransition as jest.Mock).mock.calls[0][1];
    expect(Object.keys(config)).toEqual(['resizeMode']);
  });

  test('does not trigger for an expanded prop that is not listed', () => {
    run('inset', { gap: 0 }, { gap: 10 });

    expect(runCSSTransition).not.toHaveBeenCalled();
  });

  test('still triggers for a prop listed by its own name', () => {
    run('rowGap', { rowGap: 0 }, { rowGap: 10 });

    expect(runCSSTransition).toHaveBeenCalledTimes(1);
    const config = (runCSSTransition as jest.Mock).mock.calls[0][1];
    expect(Object.keys(config)).toEqual(['rowGap']);
  });
});
