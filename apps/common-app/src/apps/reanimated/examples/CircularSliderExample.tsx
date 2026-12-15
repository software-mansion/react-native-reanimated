import React from 'react';
import type { ColorValue } from 'react-native';
import { StyleSheet, TextInput, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  interpolate,
  useAnimatedProps,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { scheduleOnMain } from 'react-native-worklets';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const AnimatedInput = Animated.createAnimatedComponent(TextInput);

interface Point {
  x: number;
  y: number;
}

function polarToCartesian(angle: number, radius: number, center: Point) {
  'worklet';
  const a = ((angle - 90) * Math.PI) / 180;
  return {
    x: center.x + radius * Math.cos(a),
    y: center.y + radius * Math.sin(a),
  };
}

function cartesianToPolar(point: Point, center: Point) {
  'worklet';
  // Angle measured clockwise from 12 o'clock, in [0, 360).
  // atan2 handles points straight above or below the center, where
  // atan(dy / dx) divides by zero and returns the opposite side of the circle.
  const angle =
    (Math.atan2(point.x - center.x, center.y - point.y) * 180) / Math.PI;
  return (angle + 360) % 360;
}

function valueToAngle(value: number, min: number, max: number) {
  'worklet';
  return interpolate(value, [min, max], [0, 360]);
}

function angleToValue(angle: number, min: number, max: number) {
  'worklet';
  return interpolate(angle, [0, 360], [min, max]);
}

type CircularSliderProps = {
  size: number;
  circleRadius: number;
  knobRadius: number;
  knobColor: ColorValue;
  progressLineWidth: number;
  progressLineColor: ColorValue;
  trackLineWidth: number;
  trackLineColor: ColorValue;
  value: number;
  min: number;
  max: number;
  onValueChange?: (value: number) => void;
};

function CircularSlider(props: CircularSliderProps) {
  const {
    size,
    circleRadius,
    knobRadius,
    knobColor,
    progressLineWidth,
    progressLineColor,
    trackLineWidth,
    trackLineColor,
    value,
    min,
    max,
    onValueChange,
  } = props;

  const center = { x: size / 2, y: size / 2 };

  const currentAngle = useSharedValue(valueToAngle(value, min, max));

  const currentValue = useDerivedValue(() =>
    Math.floor(angleToValue(currentAngle.value, min, max))
  );

  const knobPosition = useDerivedValue(() =>
    polarToCartesian(currentAngle.value, circleRadius, center)
  );

  const start = polarToCartesian(0, circleRadius, center);

  const animatedPathProps = useAnimatedProps(() => {
    const end = knobPosition.value;
    return {
      d: `M${start.x} ${start.y} A ${circleRadius} ${circleRadius} 0 ${
        currentAngle.value > 180 ? 1 : 0
      } 1 ${end.x} ${end.y}`,
    };
  });

  const animatedKnobProps = useAnimatedProps(() => {
    const p = knobPosition.value;
    return {
      cx: p.x,
      cy: p.y,
    };
  });

  const animatedInputProps = useAnimatedProps(() => {
    const text = String(currentValue.value);
    return { text, defaultValue: text };
  });

  const gesture = usePanGesture({
    minDistance: 0,
    onFinalize: () => {
      if (onValueChange) {
        scheduleOnMain(onValueChange, currentValue.value);
      }
    },
    onUpdate: ({ x, y }) => {
      // The angle is undefined at the center, so keep the previous value
      if (x === center.x && y === center.y) {
        return;
      }
      currentAngle.value = cartesianToPolar({ x, y }, center);
    },
  });

  return (
    <>
      <GestureDetector gesture={gesture}>
        <Animated.View>
          <Svg width={size} height={size}>
            <Circle
              cx={center.x}
              cy={center.y}
              r={circleRadius}
              stroke={trackLineColor}
              strokeWidth={trackLineWidth}
              fill="none"
            />
            <AnimatedPath
              stroke={progressLineColor}
              strokeWidth={progressLineWidth}
              fill="none"
              animatedProps={animatedPathProps}
            />
            <AnimatedCircle
              r={knobRadius}
              fill={knobColor}
              animatedProps={animatedKnobProps}
            />
          </Svg>
        </Animated.View>
      </GestureDetector>
      <AnimatedInput
        editable={false}
        animatedProps={animatedInputProps}
        style={styles.input}
      />
    </>
  );
}

export default function CircularSliderExample() {
  return (
    <View style={styles.container}>
      <CircularSlider
        size={300}
        circleRadius={120}
        knobRadius={20}
        knobColor="black"
        progressLineWidth={20}
        progressLineColor="gold"
        trackLineWidth={10}
        trackLineColor="lightgray"
        value={20}
        min={0}
        max={100}
        onValueChange={console.log}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    fontSize: 80,
    fontVariant: ['tabular-nums'],
    position: 'absolute',
    color: 'black',
    pointerEvents: 'none',
    textAlign: 'center',
  },
});
