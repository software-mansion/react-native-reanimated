import { StrictMode, useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { useTestRef } from '../../../ReJest/RuntimeTestsApi';

export function AssignValueExample() {
  const width = useSharedValue(100);
  const animatedStyle = useAnimatedStyle(() => ({
    width: withTiming(width.value),
  }));
  useEffect(() => {
    width.value = 200;
  }, [width]);

  return (
    <StrictMode>
      <Animated.View
        style={[{ height: 100, backgroundColor: 'green' }, animatedStyle]}
      />
    </StrictMode>
  );
}

export function AssignAnimationExample() {
  const width = useSharedValue(100);
  const animatedStyle = useAnimatedStyle(() => ({
    width: width.value,
  }));
  useEffect(() => {
    width.value = withTiming(200);
  }, [width]);

  return (
    <StrictMode>
      <Animated.View
        style={[{ height: 100, backgroundColor: 'green' }, animatedStyle]}
      />
    </StrictMode>
  );
}

const defaultStyle = { width: 100, height: 100, backgroundColor: 'orange' };

export function EnteringExample() {
  const ref = useTestRef('box');
  return (
    <StrictMode>
      <Animated.View ref={ref} entering={FadeIn} style={defaultStyle} />
    </StrictMode>
  );
}

export function LayoutExample({ moved }: { moved: boolean }) {
  const ref = useTestRef('box');
  return (
    <StrictMode>
      <View collapsable={false}>
        {moved && <View style={defaultStyle} />}
        <Animated.View
          ref={ref}
          layout={LinearTransition}
          style={defaultStyle}
        />
      </View>
    </StrictMode>
  );
}

export function ExitingExample({ visible }: { visible: boolean }) {
  const ref = useTestRef('box');
  return (
    <StrictMode>
      {visible && (
        <Animated.View ref={ref} exiting={FadeOut} style={defaultStyle} />
      )}
    </StrictMode>
  );
}
