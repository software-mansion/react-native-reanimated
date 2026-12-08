import Animated from 'react-native-reanimated';

import {
  describe,
  expectEventually,
  getTestComponent,
  render,
  test,
  useTestRef,
} from '../../../ReJest/RuntimeTestsApi';

describe('CSS animation on a screen without worklet animations', () => {
  test('changes the mounted view', async () => {
    await render(<FadingBox />);
    await expectEventually(
      async () => (await getTestComponent('box').getMountedViewProps())?.opacity
    ).toBeWithinRange(0, 0.95);
  });
});

function FadingBox() {
  const ref = useTestRef('box');
  return (
    <Animated.View
      ref={ref}
      style={{
        animationDuration: '10s',
        animationName: { from: { opacity: 1 }, to: { opacity: 0 } },
        animationTimingFunction: 'linear',
        backgroundColor: 'red',
        height: 50,
        width: 50,
      }}
    />
  );
}
