import React from 'react';
import type { ViewProps } from 'react-native';
import { View } from 'react-native';
import Animated, { css } from 'react-native-reanimated';

import {
  describe,
  expect,
  getTestComponent,
  render,
  test,
  useTestRef,
  wait,
  waitForFrames,
} from '../../../ReJest/RuntimeTestsApi';

const BOX_SIZE = 100;
const TRANSITION_MS = 2000;

type InnerView = React.ComponentRef<typeof View>;
type InnerRef = React.RefObject<InnerView | null>;
type HostProps = ViewProps & { innerRef: InnerRef };

const controls: { swapInnerView?: () => void } = {};

class SelfSwappingHost extends React.Component<HostProps, { key: number }> {
  state = { key: 0 };
  hostView: InnerView | null = null;

  componentDidMount() {
    controls.swapInnerView = () =>
      this.setState(({ key }) => ({ key: key + 1 }));
  }

  getAnimatableRef() {
    return this.hostView;
  }

  render() {
    const { innerRef, ...viewProps } = this.props;
    return (
      <View
        key={this.state.key}
        ref={(view) => {
          this.hostView = view;
          innerRef.current = view;
        }}
        {...viewProps}
      />
    );
  }
}

const AnimatedSelfSwappingHost =
  Animated.createAnimatedComponent(SelfSwappingHost);

const caughtErrors: string[] = [];

class RecordingBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    caughtErrors.push(`${error.message}\n${error.stack ?? ''}`);
    console.log(
      `[detachedHostRebinding] caught: ${error.message}\n${error.stack}`
    );
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Example({
  highlighted,
  generation = 0,
}: {
  highlighted: boolean;
  generation?: number;
}) {
  const innerRef = useTestRef('box');
  return (
    <RecordingBoundary>
      <AnimatedSelfSwappingHost
        innerRef={innerRef}
        style={[
          styles.box,
          { backgroundColor: highlighted ? 'blue' : 'red', zIndex: generation },
        ]}
      />
    </RecordingBoundary>
  );
}

const styles = css.create({
  box: {
    height: BOX_SIZE,
    transitionDuration: TRANSITION_MS,
    transitionProperty: 'backgroundColor',
    transitionTimingFunction: 'linear',
    width: BOX_SIZE,
  },
});

function redChannel(hexColor: string) {
  return parseInt(hexColor.slice(1, 3), 16);
}

describe('CSS bindings after a detached getAnimatableRef host', () => {
  test('rebind to the new view when the wrapper updates after the old view is gone', async () => {
    caughtErrors.length = 0;
    await render(<Example highlighted={false} />);
    await waitForFrames(3);
    const previousTag = getTestComponent('box').getTag();

    controls.swapInnerView?.();
    await waitForFrames(5);
    await wait(200);
    expect(getTestComponent('box').getTag()).not.toBe(previousTag);

    await render(<Example highlighted={false} generation={1} />);
    await waitForFrames(3);
    expect(caughtErrors.length).toBe(0);

    await render(<Example highlighted generation={1} />);
    await wait(TRANSITION_MS / 2);

    const presented = await getTestComponent('box').getPresentedViewProps();
    expect(redChannel(presented?.backgroundColor ?? '')).toBeWithinRange(
      40,
      215
    );

    await render(null);
  });

  test('transition the new view when the first update after the swap changes the color', async () => {
    caughtErrors.length = 0;
    await render(<Example highlighted={false} />);
    await waitForFrames(3);
    const previousTag = getTestComponent('box').getTag();

    controls.swapInnerView?.();
    await waitForFrames(5);
    await wait(200);
    expect(getTestComponent('box').getTag()).not.toBe(previousTag);

    await render(<Example highlighted />);
    await wait(TRANSITION_MS / 2);
    expect(caughtErrors.length).toBe(0);

    const presented = await getTestComponent('box').getPresentedViewProps();
    expect(redChannel(presented?.backgroundColor ?? '')).toBeWithinRange(
      40,
      215
    );

    await render(null);
  });
});
