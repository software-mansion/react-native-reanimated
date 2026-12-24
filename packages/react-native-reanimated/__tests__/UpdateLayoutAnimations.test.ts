import type { EntryExitAnimationFunction } from '../src/commonTypes';
import { LayoutAnimationType } from '../src/commonTypes';
import { configureLayoutAnimationBatch } from '../src/core';
import { updateLayoutAnimations } from '../src/UpdateLayoutAnimations.native';

jest.mock('react-native-worklets', () => ({
  ...jest.requireActual('../../react-native-worklets/src/mock'),
  createSerializable: (value: unknown) => ({ serialized: value }),
}));
jest.mock('../src/core', () => ({ configureLayoutAnimationBatch: jest.fn() }));
jest.mock('../src/layoutReanimation/animationsManager', () => ({
  initializeLayoutAnimationsManager: jest.fn(),
}));

const configure = configureLayoutAnimationBatch as jest.Mock;
const animation: EntryExitAnimationFunction = () => ({
  initialValues: {},
  animations: {},
});

const noSharedTransition = {
  sharedTransitionTag: undefined,
  sharedTransitionCallback: undefined,
  sharedTransitionContentFade: undefined,
  sharedTransitionFollowsTarget: undefined,
};

function lastBatch() {
  return configure.mock.lastCall?.[0];
}

describe('updateLayoutAnimations', () => {
  test('configures the next update after a rejected one', () => {
    const error = new Error(
      '[Reanimated] `sharedTransitionTag` must be a string.'
    );
    configure.mockImplementationOnce(() => {
      throw error;
    });

    expect(() =>
      updateLayoutAnimations(
        1,
        LayoutAnimationType.SHARED_ELEMENT_TRANSITION,
        undefined,
        { sharedTransitionTag: 7 as unknown as string }
      )
    ).toThrow(error);
    updateLayoutAnimations(2, LayoutAnimationType.LAYOUT);

    expect(configure).toHaveBeenLastCalledWith([
      expect.objectContaining({ viewTag: 2 }),
    ]);
  });

  test('puts frameDriven of a layout animation in the batch item', () => {
    updateLayoutAnimations(3, LayoutAnimationType.LAYOUT, animation, {
      frameDriven: true,
    });

    expect(lastBatch()).toStrictEqual([
      {
        viewTag: 3,
        type: LayoutAnimationType.LAYOUT,
        config: { serialized: animation },
        frameDriven: true,
        ...noSharedTransition,
      },
    ]);
  });

  test('configures an unmounting exit without the unmounting flag in the batch item', () => {
    updateLayoutAnimations(4, LayoutAnimationType.EXITING, animation, {
      frameDriven: false,
      isUnmounting: true,
    });

    expect(lastBatch()).toStrictEqual([
      {
        viewTag: 4,
        type: LayoutAnimationType.EXITING,
        config: { serialized: animation },
        frameDriven: false,
        ...noSharedTransition,
      },
    ]);
  });

  test('puts each shared transition option in its batch field', () => {
    const callback = jest.fn();
    const fadeIn: EntryExitAnimationFunction = () => ({
      initialValues: {},
      animations: {},
    });

    updateLayoutAnimations(
      5,
      LayoutAnimationType.SHARED_ELEMENT_TRANSITION,
      animation,
      {
        sharedTransitionTag: 'hero',
        sharedTransitionContentFade: { fadeIn, fadeOutEnd: 0.25 },
        sharedTransitionCallback: callback,
        sharedTransitionFollowsTarget: true,
      }
    );

    expect(lastBatch()).toStrictEqual([
      {
        viewTag: 5,
        type: LayoutAnimationType.SHARED_ELEMENT_TRANSITION,
        config: { serialized: animation },
        frameDriven: undefined,
        sharedTransitionTag: 'hero',
        sharedTransitionCallback: { serialized: callback },
        sharedTransitionContentFade: {
          fadeIn: { serialized: fadeIn },
          fadeOutEnd: 0.25,
        },
        sharedTransitionFollowsTarget: true,
      },
    ]);
  });

  test('removes an animation with every option undefined', () => {
    updateLayoutAnimations(
      6,
      LayoutAnimationType.SHARED_ELEMENT_TRANSITION_PROGRESS
    );

    expect(lastBatch()).toStrictEqual([
      {
        viewTag: 6,
        type: LayoutAnimationType.SHARED_ELEMENT_TRANSITION_PROGRESS,
        config: undefined,
        frameDriven: undefined,
        ...noSharedTransition,
      },
    ]);
  });
});
