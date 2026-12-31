'use strict';
import type { Component, ElementType, JSX, RefObject } from 'react';
import type {
  FlatList,
  HostInstance,
  ScrollView,
  SectionList,
  TextStyle,
  TransformsStyle,
  ViewStyle,
} from 'react-native';
import type { SerializableRef, WorkletFunction } from 'react-native-worklets';

import type {
  ResolvableSpringConfig,
  SpringCache,
} from './animation/spring/springUtils';
import type { Maybe, MutuallyExclusiveUnion } from './common';
import type { CSSStyle } from './css';
import type { EasingFunctionFactory } from './Easing';
import type { AnimatedStyleHandle, Descriptor } from './hook/commonTypes';

export interface ViewDescriptorsWrapper {
  value: Readonly<Descriptor[]>;
}

type LayoutAnimationOptions =
  | 'originX'
  | 'originY'
  | 'width'
  | 'height'
  | 'borderRadius'
  | 'globalOriginX'
  | 'globalOriginY';

type CurrentLayoutAnimationValues = {
  [K in LayoutAnimationOptions as `current${Capitalize<string & K>}`]: number;
};

type TargetLayoutAnimationValues = {
  [K in LayoutAnimationOptions as `target${Capitalize<string & K>}`]: number;
};

interface WindowDimensions {
  windowWidth: number;
  windowHeight: number;
}

export interface KeyframeProps extends StyleProps {
  easing?: EasingFunction | EasingFunctionFactory;
}

// `easing` describes the transition into a keyframe, so the first frame can't have it.
type FirstKeyframe = KeyframeProps & { easing?: never };

type FirstFrame = MutuallyExclusiveUnion<
  [{ 0: FirstKeyframe }, { from: FirstKeyframe }]
>;

type LastFrame = MutuallyExclusiveUnion<
  [{ 100?: KeyframeProps }, { to: KeyframeProps }]
>;

export type ValidKeyframeProps = FirstFrame &
  LastFrame &
  Record<number, KeyframeProps>;

export type MaybeInvalidKeyframeProps = Record<number, KeyframeProps> & {
  to?: KeyframeProps;
  from?: KeyframeProps;
};

export type LayoutAnimation = {
  initialValues: StyleProps;
  animations: StyleProps;
  callback?: ((finished: boolean) => void) | undefined;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnimationFunction = (a?: any, b?: any, c?: any) => any; // this is just a temporary mock

export type EntryAnimationsValues = TargetLayoutAnimationValues &
  WindowDimensions;

export type ExitAnimationsValues = CurrentLayoutAnimationValues &
  WindowDimensions;

export type EntryExitAnimationFunction =
  | ((targetValues: EntryAnimationsValues) => LayoutAnimation)
  | ((targetValues: ExitAnimationsValues) => LayoutAnimation)
  | (() => LayoutAnimation);

export type AnimationConfigFunction<T> = (targetValues: T) => LayoutAnimation;

export type LayoutAnimationValues = CurrentLayoutAnimationValues &
  TargetLayoutAnimationValues &
  WindowDimensions;

export enum LayoutAnimationType {
  ENTERING = 1,
  EXITING = 2,
  LAYOUT = 3,
  /** Keyed by view tag. */
  SHARED_ELEMENT_TRANSITION = 4,
  /** Keyed by placeholder nativeID until the view mounts. */
  SHARED_ELEMENT_TRANSITION_NATIVE_ID = 5,
  /** Keyed by view tag. */
  SHARED_ELEMENT_TRANSITION_PROGRESS = 6,
  /** Keyed by placeholder nativeID until the view mounts. */
  SHARED_ELEMENT_TRANSITION_PROGRESS_NATIVE_ID = 7,
}

export type LayoutAnimationFunction = (
  targetValues: LayoutAnimationValues
) => LayoutAnimation;

export type LayoutAnimationStartFunction = (
  tag: number,
  type: LayoutAnimationType,
  yogaValues: Partial<LayoutAnimationValues>,
  config: (arg: Partial<LayoutAnimationValues>) => LayoutAnimation
) => void;

/**
 * One operation of a `transform` leaf in its native form: a length in points,
 * an angle in radians, or a factor.
 */
export type NativeTransformOperation = { kind: string; value: number };

/** The fields of `SpringTiming` in `NativeAnimationTiming.h`. */
export type NativeSpringTiming = {
  decay: number;
  frequency: number;
  initialVelocity: number;
};

/**
 * One piece of a timeline of numbers. It ends at `endOffset` of the duration of
 * its track, at `endValue`. The control points are in the units of the segment.
 * A segment with no control points and no spring is linear.
 */
export type NativeLeafSegment = {
  endOffset: number;
  endValue: number;
} & (
  | { cubicBezier?: [number, number, number, number]; spring?: never }
  | { spring: NativeSpringTiming; cubicBezier?: never }
);

/**
 * The timeline of one operation of a `transform` leaf: its native scalar at the
 * start of the track, then its segments.
 */
export type NativeOperationTimeline = {
  kind: string;
  start: number;
  segments: NativeLeafSegment[];
};

/**
 * The timeline of a leaf after its delay. The last segment of each list ends at
 * 1. A leaf of numbers has one list of segments. A `transform` leaf has one
 * timeline for each operation, in the order of the style array.
 */
export type NativeLeafTrack = { delayMs: number; durationMs: number } & (
  | { kind: 'scalar'; segments: NativeLeafSegment[] }
  | { kind: 'transform'; operations: NativeOperationTimeline[] }
);

/** What the native route takes from one layout animation. */
export type NativeLayoutLimits = {
  leaves: number;
  transformOperations: number;
  /**
   * The sum of the segments of the tracks of the animation. A `transform` track
   * counts the sum of the segments of its operation timelines.
   */
  segments: number;
};

export type NativeLayoutPlatformRules = {
  movesOnlyPlanarTransforms: boolean;
  /**
   * The display refresh period in ms when the screen shows a new native track
   * some refreshes after its command; 0 when the track starts at its command.
   */
  replacementLeadRefreshMs: number;
};

/** What the native route reads from the result of a layout animation builder. */
export type LayoutAnimationBuildSummary = {
  /** The start time of the animation. All starts of one batch share it. */
  originMs: number;
  /**
   * How far the frames of the native tracks are behind the clock at the start,
   * in ms. `originMs` has it already.
   */
  nativeFrameLagMs: number;
  /**
   * The limit of the caller that the builder exceeds with its animations,
   * operations, or segments. The caller does not route the animation.
   */
  exceededLimit: keyof NativeLayoutLimits | null;
  refusedTarget: 'NonPlanarTransform' | null;
  /** An initial value has no animation. */
  hasInitialOnlyKeys: boolean;
  /**
   * Each leaf jumps to its end after its delay: each track has no duration, and
   * one has a delay. The frame driver plays it.
   */
  jumpsAfterDelay: boolean;
  /**
   * The frame driver gives a result that native playback cannot repeat, because
   * of a live leaf of the view.
   */
  needsFrameDriver: boolean;
  /**
   * A leaf has the key of a live leaf of the view and does not continue it. An
   * exit then starts from the live value.
   */
  replacesLiveLeaf: boolean;
  leaves: {
    key: string;
    /**
     * The value of the builder, or the native form of a `transform` leaf. A
     * `transform` leaf with no native form has no value.
     */
    initialValue: unknown;
    /** Absent when the leaf has no native timeline. */
    track?: NativeLeafTrack | undefined;
    /**
     * A phase with no duration is not the one phase of the timeline of the
     * leaf, so the timeline has no track form.
     */
    hasPhaseOfNoDuration?: true | undefined;
    /** The live leaf of the key keeps its timeline, so the key needs no track. */
    continuesLiveLeaf: boolean;
  }[];
};

/** A leaf of a build whose native track plays on the view of a new start. */
export type LiveLayoutLeaf = {
  buildId: number;
  key: string;
  /**
   * How far the origin of the view moved to a new parent on the axis of the
   * leaf since the build. `startBuilt` shows the leaf at this offset. `build`
   * and `captureLiveLeaves` use the values of the leaf without it.
   */
  offset?: number;
};

export type LayoutAnimationsManager = {
  start: (...args: Parameters<LayoutAnimationStartFunction>) => boolean;
  stop: (tag: number) => void;
} & Partial<NativeLayoutBuilds>;

/** Exists only when the native layout animation flag of the platform is on. */
export type NativeLayoutBuilds = {
  springCache: SpringCache;
  /**
   * Calls the builder and keeps its result under `buildId`. Has no result when
   * the builder throws; `startBuilt` then reports the error.
   */
  build: (
    buildId: number,
    yogaValues: Partial<LayoutAnimationValues>,
    config: (arg: Partial<LayoutAnimationValues>) => LayoutAnimation,
    limits: NativeLayoutLimits,
    platformRules: NativeLayoutPlatformRules,
    liveLeaves: LiveLayoutLeaf[]
  ) => LayoutAnimationBuildSummary | undefined;
  /** Gives the value that each live leaf has at the start time of this batch. */
  captureLiveLeaves: (liveLeaves: LiveLayoutLeaf[]) => Record<string, unknown>;
  /**
   * Starts the frame-driven animation of a build and releases the build. The
   * animation continues the live leaves from their state at the start time of
   * the build. It leaves out the leaves of the build with `overwrittenKeys`: a
   * later write replaced their end values on the view. Returns `false` when the
   * animation cannot start, after it reports the error on the React Native
   * runtime.
   */
  startBuilt: (
    tag: number,
    type: LayoutAnimationType,
    buildId: number,
    liveLeaves: LiveLayoutLeaf[],
    isNativeHandover?: boolean,
    overwrittenKeys?: string[]
  ) => boolean;
  /**
   * Calls the callback of a build that plays natively. A second call does
   * nothing.
   */
  finishBuilt: (buildId: number, finished: boolean) => void;
  releaseBuilt: (buildId: number) => void;
  /**
   * The number of builds that wait for `startBuilt` or `releaseBuilt`. Only
   * runtime tests read it.
   */
  pendingBuildCount: () => number;
};

export interface ILayoutAnimationBuilder {
  build: () => LayoutAnimationFunction;
}

export interface BaseLayoutAnimationConfig {
  duration?: number;
  easing?: EasingFunction | EasingFunctionFactory;
  type?: AnimationFunction;
  damping?: number;
  dampingRatio?: number;
  mass?: number;
  stiffness?: number;
  overshootClamping?: boolean;
  energyThreshold?: number;
}

export interface BaseBuilderAnimationConfig extends BaseLayoutAnimationConfig {
  rotate?: number | string;
}

export type LayoutAnimationAndConfig = [
  AnimationFunction,
  BaseBuilderAnimationConfig,
];

export interface IEntryExitAnimationBuilder {
  build: () => EntryExitAnimationFunction;
}

export interface IEntryAnimationBuilder {
  build: () => AnimationConfigFunction<EntryAnimationsValues>;
}

export interface IExitAnimationBuilder {
  build: () => AnimationConfigFunction<ExitAnimationsValues>;
}

/**
 * Used to configure the `.defaultTransitionType()` shared transition modifier.
 *
 * @experimental
 */

export type EntryExitAnimationsValues =
  | EntryAnimationsValues
  | ExitAnimationsValues;

export type StylePropsWithArrayTransform = StyleProps & {
  transform?: TransformArrayItem[];
};

export interface LayoutAnimationBatchItem {
  viewTag: number;
  type: LayoutAnimationType;
  config: SerializableRef | undefined;
  frameDriven?: boolean | undefined;
  sharedTransitionTag?: string | undefined;
  sharedTransitionCallback?: SerializableRef | undefined;
  sharedTransitionContentFade?:
    | {
        fadeIn: SerializableRef<EntryExitAnimationFunction>;
        fadeOutEnd: number;
      }
    | undefined;
  sharedTransitionFollowsTarget?: boolean | undefined;
}

export type RequiredKeys<T, K extends keyof T> = T & {
  [P in K]-?: Exclude<T[P], undefined>;
};

export interface StyleProps extends ViewStyle, TextStyle {
  originX?: number;
  originY?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

/**
 * A value that can be used both on the [JavaScript
 * thread](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#javascript-thread)
 * and the [UI
 * thread](https://docs.swmansion.com/react-native-reanimated/docs/fundamentals/glossary#ui-thread).
 *
 * Shared values are defined using
 * [useSharedValue](https://docs.swmansion.com/react-native-reanimated/docs/core/useSharedValue)
 * hook. You access and modify shared values by their `.value` property.
 */
export interface SharedValue<Value = unknown> {
  value: Value;
  get(): Value;
  set(value: Value | ((value: Value) => Value)): void;
  addListener: (listenerID: number, listener: (value: Value) => void) => void;
  removeListener: (listenerID: number) => void;
  modify: (modifier?: (value: Value) => Value, forceUpdate?: boolean) => void;
}

/**
 * Due to pattern of `MaybeSharedValue` type present in `AnimatedProps`
 * (`AnimatedStyle`), contravariance breaks types for animated styles etc.
 * Instead of refactoring the code with small chances of success, we just
 * disable contravariance for `SharedValue` in this problematic case.
 */
export type SharedValueDisableContravariance<Value = unknown> = Omit<
  SharedValue<Value>,
  'set' | 'modify'
>;

export interface Mutable<Value = unknown> extends SharedValue<Value> {
  _isReanimatedSharedValue: true;
  _animation?: AnimationObject<Value> | null; // only in Native
  /**
   * `_value` prop should only be accessed by the `valueSetter` implementation
   * which may make the decision about updating the mutable value depending on
   * the provided new value. All other places should only attempt to modify the
   * mutable by assigning to `value` prop directly or by calling the `set`
   * method.
   */
  _value: Value;
  /**
   * Defined on the UI Runtime host mutable and as a no-op on web and Guest
   * mutables.
   */
  setDirtyFlag: (dirty: boolean) => void;
}

export type MapperRawInputs = unknown[];

export type MapperOutputs = SharedValue[];

export type MapperExtractedInputs = SharedValue[];

export type Mapper = {
  id: number;
  dirty: boolean;
  worklet: () => void;
  inputs: MapperExtractedInputs;
  outputs?: MapperOutputs | undefined;
};

export type MapperRegistry = {
  start: (
    mapperID: number,
    worklet: (forceUpdate?: boolean) => void,
    inputs: MapperRawInputs,
    outputs?: MapperOutputs
  ) => void;
  stop: (mapperID: number) => void;
};

export type AnimatedPropsAdapterFunction = (
  props: Record<string, unknown>
) => void;

export type AnimatedPropsAdapterWorklet = WorkletFunction<
  [props: Record<string, unknown>],
  void
>;

export interface NestedObject<T> {
  [key: string]: NestedObjectValues<T>;
}

export type NestedObjectValues<T> =
  | T
  | Array<NestedObjectValues<T>>
  | NestedObject<T>;

type Animatable = number | string | Array<number>;

export type AnimatableValueObject = { [key: string]: Animatable };

export type AnimatableValue = Animatable | AnimatableValueObject;

/** The easing of a timing phase. The native route fits a function. */
export type NativeEasing =
  | { kind: 'linear' }
  | { kind: 'cubicBezier'; controlPoints: [number, number, number, number] }
  | { kind: 'function'; easing: EasingFunction };

export type NativeHoldPhase = { kind: 'hold'; durationMs: number };

export type NativeTimingPhase = {
  kind: 'timing';
  durationMs: number;
  /** A string is a number with a unit. */
  toValue: number | string;
  easing: NativeEasing;
};

/**
 * `config` is a copy of the configuration of `withSpring`, because its start
 * changes the configuration. The duration of the phase depends on its start
 * value.
 */
export type NativeSpringPhase = {
  kind: 'spring';
  /** A string is a number with a unit. */
  toValue: number | string;
  config: ResolvableSpringConfig;
};

/** The phases are in the order of time. Only holds come before a spring. */
export type NativeTimingDescription = {
  phases: (NativeHoldPhase | NativeTimingPhase | NativeSpringPhase)[];
};

export interface AnimationObject<T = AnimatableValue> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
  callback?: AnimationCallback | undefined;
  __nativeTiming?: NativeTimingDescription | undefined;
  current?: T | undefined;
  toValue?: AnimationObject<T>['current'];
  startValue?: AnimationObject<T>['current'];
  finished?: boolean;
  strippedCurrent?: number | undefined;
  cancelled?: boolean;
  reduceMotion?: boolean | undefined;

  __prefix?: string | undefined;
  __suffix?: string | undefined;
  __startTimestamp?: Timestamp | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onFrame: (animation: any, timestamp: Timestamp) => boolean;
  // Moves the start set by `onStart`, until the animation has advanced past it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  setStartTime?: (animation: any, timestamp: Timestamp) => void;
  onStart: (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    nextAnimation: any,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    current: any,
    timestamp: Timestamp,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    previousAnimation: any
  ) => void;
}

export interface Animation<T extends AnimationObject> extends AnimationObject {
  onFrame: (animation: T, timestamp: Timestamp) => boolean;
  setStartTime?: (animation: T, timestamp: Timestamp) => void;
  onStart: (
    nextAnimation: T,
    current: AnimatableValue,
    timestamp: Timestamp,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    previousAnimation: Animation<any> | null | T
  ) => void;
}

export enum SensorType {
  ACCELEROMETER = 1,
  GYROSCOPE = 2,
  GRAVITY = 3,
  MAGNETIC_FIELD = 4,
  ROTATION = 5,
}
export enum IOSReferenceFrame {
  XArbitraryZVertical,
  XArbitraryCorrectedZVertical,
  XMagneticNorthZVertical,
  XTrueNorthZVertical,
  Auto,
}

export type SensorConfig = {
  interval: number | 'auto';
  adjustToInterfaceOrientation: boolean;
  iosReferenceFrame: IOSReferenceFrame;
};

export type AnimatedSensor<T extends SensorValue> = {
  sensor: SharedValue<T>;
  unregister: () => void;
  isAvailable: boolean;
  config: SensorConfig;
};

/**
 * A function called upon animation completion. If the animation is cancelled,
 * the callback will receive `false` as the argument; otherwise, it will receive
 * `true`.
 */
export type AnimationCallback = (
  finished?: boolean,
  current?: AnimatableValue
) => void;

export type Timestamp = number;

export type Value3D = {
  x: number;
  y: number;
  z: number;
  interfaceOrientation: InterfaceOrientation;
};

export type ValueRotation = {
  qw: number;
  qx: number;
  qy: number;
  qz: number;
  yaw: number;
  pitch: number;
  roll: number;
  interfaceOrientation: InterfaceOrientation;
};

export type SensorValueMap = {
  [SensorType.ACCELEROMETER]: Value3D;
  [SensorType.GYROSCOPE]: Value3D;
  [SensorType.GRAVITY]: Value3D;
  [SensorType.MAGNETIC_FIELD]: Value3D;
  [SensorType.ROTATION]: ValueRotation;
};

export type SensorValue = SensorValueMap[SensorType];

export enum InterfaceOrientation {
  ROTATION_0 = 0,
  ROTATION_90 = 90,
  ROTATION_180 = 180,
  ROTATION_270 = 270,
}

export type ShadowNodeWrapper = {
  __nativeStateShadowNodeWrapper: never;
};

export type SettledUpdate = {
  viewTag: number;
  props: StyleProps;
  style: StyleProps;
  keysLastWrittenByAnimatedStyle: string[];
};

export enum KeyboardState {
  UNKNOWN = 0,
  OPENING = 1,
  OPEN = 2,
  CLOSING = 3,
  CLOSED = 4,
}

export type AnimatedKeyboardInfo = {
  height: SharedValue<number>;
  state: SharedValue<KeyboardState>;
};

/**
 * @param x - A number representing X coordinate relative to the parent
 *   component.
 * @param y - A number representing Y coordinate relative to the parent
 *   component.
 * @param width - A number representing the width of the component.
 * @param height - A number representing the height of the component.
 * @param pageX - A number representing X coordinate relative to the screen.
 * @param pageY - A number representing Y coordinate relative to the screen.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/advanced/measure#returns
 */
export interface MeasuredDimensions {
  x: number;
  y: number;
  width: number;
  height: number;
  pageX: number;
  pageY: number;
}

export interface AnimatedKeyboardOptions {
  isStatusBarTranslucentAndroid?: boolean | undefined;
  isNavigationBarTranslucentAndroid?: boolean | undefined;
}

/**
 * @param System - If the `Reduce motion` accessibility setting is enabled on
 *   the device, disable the animation. Otherwise, enable the animation.
 * @param Always - Disable the animation.
 * @param Never - Enable the animation.
 * @see https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility
 */
export enum ReduceMotion {
  System = 'system',
  Always = 'always',
  Never = 'never',
}

export type EasingFunction = (t: number) => number;

export type TransformArrayItem = Extract<
  TransformsStyle['transform'],
  Array<unknown>
>[number];

type MaybeSharedValue<Value> =
  | Value
  | (Value extends AnimatableValue
      ? SharedValueDisableContravariance<Value>
      : never);

type MaybeSharedValueRecursive<Value> = Value extends readonly (infer Item)[]
  ?
      | SharedValueDisableContravariance<Item[]>
      | (MaybeSharedValueRecursive<Item> | Item)[]
  : Value extends object
    ?
        | SharedValueDisableContravariance<Value>
        | {
            [Key in keyof Value]:
              | MaybeSharedValueRecursive<Value[Key]>
              | Value[Key];
          }
    : MaybeSharedValue<Value>;

export type AnimatedStyle<TStyle> =
  | CSSStyle<TStyle>
  | MaybeSharedValueRecursive<TStyle>
  | AnimatedStyleHandle<TStyle>;

export type AnimatedTransform = MaybeSharedValueRecursive<
  TransformsStyle['transform']
>;

export type StyleUpdaterContainer = RefObject<
  ((forceUpdate: boolean) => void) | undefined
>;

type GetProp<T, K extends PropertyKey> = K extends keyof T ? T[K] : undefined;

type ScrollResponderType = InternalHostInstance &
  Partial<
    ReturnType<
      NonNullable<
        | GetProp<ScrollView, 'getScrollResponder'>
        | GetProp<FlatList, 'getScrollResponder'>
        | GetProp<SectionList, 'getScrollResponder'>
      >
    > &
      JSX.Element
  >;

export type InternalHostInstance = Partial<
  HostInstance & {
    getScrollResponder: () => Maybe<ScrollResponderType>;
    getNativeScrollRef: () => Maybe<
      Partial<InternalHostInstance & typeof ScrollView>
    >;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getScrollableNode: () => any;
    __internalInstanceHandle: Record<string, unknown>;
  }
>;

export type InstanceOrElement = InternalHostInstance | ElementType | Component;
