import { render } from '@testing-library/react-native';
import type { ComponentRef } from 'react';
import { createRef, useEffect } from 'react';
import type { ScrollView } from 'react-native';

import type { AnimatedScrollViewProps } from '../src';
import Animated, { makeMutable, useAnimatedRef, useSharedValue } from '../src';
import type {
  AnimatedRef,
  ReanimatedScrollEvent,
} from '../src/hook/commonTypes';
import { WorkletEventHandler } from '../src/WorkletEventHandler';

const MOCK_SCROLL_VIEW_TAG = 1234;

jest.mock('../src/platformFunctions/findNodeHandle', () => ({
  findNodeHandle: jest.fn(() => MOCK_SCROLL_VIEW_TAG),
}));

const mockCreatedAnimatedRefs: AnimatedRef<ScrollView>[] = [];

jest.mock('../src/hook/useAnimatedRef', () => {
  const actual = jest.requireActual<{
    useAnimatedRef: typeof useAnimatedRef<ScrollView>;
  }>('../src/hook/useAnimatedRef');
  return {
    ...actual,
    useAnimatedRef: () => {
      const animatedRef = actual.useAnimatedRef();
      if (!mockCreatedAnimatedRefs.includes(animatedRef)) {
        mockCreatedAnimatedRefs.push(animatedRef);
      }
      return animatedRef;
    },
  };
});

function ScrollViewWithOffset({
  withOffset = true,
  scrollViewRef,
}: {
  withOffset?: boolean;
  scrollViewRef?: AnimatedScrollViewProps['ref'];
}) {
  const offset = useSharedValue(0);
  return (
    <Animated.ScrollView
      ref={scrollViewRef}
      scrollViewOffset={withOffset ? offset : undefined}
    />
  );
}

describe('Animated.ScrollView scrollViewOffset', () => {
  let registerForEvents: jest.SpyInstance;
  let unregisterFromEvents: jest.SpyInstance;
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    registerForEvents = jest.spyOn(
      WorkletEventHandler.prototype,
      'registerForEvents'
    );
    unregisterFromEvents = jest.spyOn(
      WorkletEventHandler.prototype,
      'unregisterFromEvents'
    );
    consoleError = jest.spyOn(console, 'error');
    mockCreatedAnimatedRefs.length = 0;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('tracks the offset without a ref', () => {
    const offset = makeMutable(0);

    render(<Animated.ScrollView scrollViewOffset={offset} />);

    expect(registerForEvents).toHaveBeenCalledTimes(1);
    expect(registerForEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    const [handler] = registerForEvents.mock
      .instances as WorkletEventHandler<ReanimatedScrollEvent>[];
    handler.worklet({
      contentOffset: { x: 0, y: 42 },
    } as ReanimatedScrollEvent);
    expect(offset.value).toBe(42);
  });

  test('tracks the offset with an animated ref, which still receives the scroll view', () => {
    const attached: boolean[] = [];
    function WithAnimatedRef() {
      const animatedRef = useAnimatedRef<Animated.ScrollView>();
      useEffect(() => {
        attached.push(animatedRef.current !== null);
      });
      return <ScrollViewWithOffset scrollViewRef={animatedRef} />;
    }

    render(<WithAnimatedRef />);

    expect(registerForEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    expect(attached).toEqual([true]);
  });

  test('tracks the offset with a ref object, which still receives the scroll view', () => {
    const refObject = createRef<ComponentRef<typeof ScrollView>>();

    render(<ScrollViewWithOffset scrollViewRef={refObject} />);

    expect(registerForEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    expect(refObject.current).not.toBeNull();
  });

  test('tracks the offset with a callback ref, which still receives the scroll view', () => {
    const instances: unknown[] = [];

    render(
      <ScrollViewWithOffset
        scrollViewRef={(instance) => {
          instances.push(instance);
        }}
      />
    );

    expect(registerForEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    expect(instances).toHaveLength(1);
    expect(instances[0]).not.toBeNull();
  });

  test('stops tracking and releases the scroll view when scrollViewOffset is removed', () => {
    const { rerender } = render(<ScrollViewWithOffset />);
    const [trackingRef] = mockCreatedAnimatedRefs;
    expect(trackingRef.current).not.toBeNull();

    rerender(<ScrollViewWithOffset withOffset={false} />);

    expect(unregisterFromEvents).toHaveBeenCalledTimes(1);
    expect(unregisterFromEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    expect(trackingRef.current).toBeNull();
  });

  test('starts tracking when scrollViewOffset is added after mount', () => {
    const { rerender } = render(<ScrollViewWithOffset withOffset={false} />);

    rerender(<ScrollViewWithOffset />);

    expect(registerForEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    expect(consoleError).not.toHaveBeenCalled();
  });

  test('stops tracking and releases the scroll view on unmount', () => {
    const { unmount } = render(<ScrollViewWithOffset />);
    const [trackingRef] = mockCreatedAnimatedRefs;
    expect(trackingRef.current).not.toBeNull();

    unmount();

    expect(unregisterFromEvents).toHaveBeenCalledTimes(1);
    expect(unregisterFromEvents).toHaveBeenCalledWith(MOCK_SCROLL_VIEW_TAG);
    expect(trackingRef.current).toBeNull();
  });
});
