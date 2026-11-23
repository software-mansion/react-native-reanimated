import type {
  Component,
  Dispatch,
  ReactNode,
  RefObject,
  SetStateAction,
} from 'react';
import type {
  AnimatedStyle,
  LayoutAnimationStartFunction,
  StyleProps,
} from 'react-native-reanimated';
import type { ShadowNodeWrapper } from 'react-native-reanimated/lib/typescript/commonTypes';

import type { TestFailure } from './utils/remoteProtocol';

export type CallTracker = {
  UICallsCount: number;
  JSCallsCount: number;
};

export type TrackerCallCount = {
  name: string;
  onJS: number;
  onUI: number;
};

export type SharedValueSnapshot<TValue extends TestValue> = {
  onJS: TValue;
  onUI: TValue;
};

export type ComponentRef = RefObject<
  (Component & { props: { style: Record<string, unknown> } }) | null
>;

export enum DescribeDecorator {
  ONLY = 'only',
  SKIP = 'skip',
}

export enum TestDecorator {
  ONLY = 'only',
  SKIP = 'skip',
  FAILING = 'failing',
}

export type TestCase = {
  name: string;
  run: MaybeAsync<void>;
  componentsRefs: Record<string, ComponentRef>;
  callsRegistry: Record<string, CallTracker>;
  errors: string[];
  skip?: boolean;
  decorator?: TestDecorator | null;
};

export type MaybeAsync<T> = () => T | Promise<T>;

export type TestSuite = {
  name: string;
  buildSuite: MaybeAsync<void>;
  testCases: TestCase[];
  nestingLevel: number;
  runtimeTestSuiteName?: string;
  beforeAll?: MaybeAsync<void>;
  afterAll?: MaybeAsync<void>;
  beforeEach?: MaybeAsync<void>;
  afterEach?: MaybeAsync<void>;
  skip?: boolean;
  decorator?: DescribeDecorator | null;
};

export type RecordingOptions = {
  nativeSource?: 'shadowTree' | 'mountedView';
};

export type MountedViewProps = {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  backgroundColor: string;
};

export type ValidPropNames =
  | 'zIndex'
  | 'opacity'
  | 'width'
  | 'height'
  | 'top'
  | 'left'
  | 'backgroundColor'
  | 'boxShadow'
  | 'backgroundImage';

export function isValidPropName(propName: string): propName is ValidPropNames {
  'worklet';
  return [
    'zIndex',
    'opacity',
    'width',
    'height',
    'top',
    'left',
    'backgroundColor',
    'boxShadow',
    'backgroundImage',
  ].includes(propName);
}

export enum ComparisonMode {
  STRING = 'STRING',
  PIXEL = 'PIXEL',
  FLOAT_DISTANCE = 'FLOAT_DISTANCE',
  NUMBER = 'NUMBER',
  FLOAT = 'FLOAT',
  COLOR = 'COLOR',
  ARRAY = 'ARRAY',
  OBJECT = 'OBJECT',
  AUTO = 'AUTO',
}

type Writable<T> = {
  -readonly [P in keyof T]: T[P];
};

export type OperationUpdate = Writable<
  | StyleProps
  | AnimatedStyle<Writable<Record<string, unknown>>>
  | Writable<Record<string, unknown>>
>;

export interface Operation {
  tag?: number;
  shadowNodeWrapper?: ShadowNodeWrapper;
  name: string;
  updates: OperationUpdate;
  isAnimatedProps: boolean;
}

export type TestValue =
  | TrackerCallCount
  | string
  | Array<unknown>
  | number
  | bigint
  | Record<string, unknown>
  | boolean
  | null
  | undefined
  | OperationUpdate
  | (() => unknown);

export type TestProgress = {
  current: number;
  total: number;
  currentName: string;
};

export type TestConfiguration = {
  render: Dispatch<SetStateAction<ReactNode | null>>;
  onProgress?: (progress: TestProgress) => void;
  onSuiteFinished?: (suiteName: string) => void;
  onReloadRequested?: (
    resumeFromSuite: string,
    summarySoFar: TestRunSummary
  ) => void;
};

export type { TestFailure };

export type TestRunSummary = {
  passed: number;
  failed: number;
  skipped: number;
  failedTests: string[];
  failures: TestFailure[];
  durationMs: number;
};

export type Mismatch = {
  index: number;
  expectedSnapshot: OperationUpdate;
  capturedSnapshot: OperationUpdate;
};

export type DefaultValue = 'not_ok' | 'ok';
export type ValueWrapper<T> = { value: T | DefaultValue };

declare global {
  var mockedAnimationTimestamp: number | undefined;
  var autoAdvanceAnimationTimer: boolean | undefined;
  var framesCount: number | undefined;
  var originalRequestAnimationFrame:
    | ((callback: (timestamp: number) => void) => void)
    | undefined;
  var originalGetAnimationTimestamp: (() => number) | undefined;
  var UpdatePropsManager: {
    update(
      descriptors: {
        value: Array<{ tag: number; shadowNodeWrapper: unknown }>;
      },
      updates: OperationUpdate,
      isAnimatedProps: boolean
    ): void;
    flush(): void;
  };
  var originalUpdatePropsManagerUpdate:
    | typeof global.UpdatePropsManager.update
    | undefined;
  var originalUpdateProps: ((operations: Operation[]) => void) | undefined;
  var originalNotifyAboutProgress:
    | ((tag: number, value: Record<string, unknown>) => void)
    | undefined;
  var scheduleOnRN: typeof import('react-native-worklets').scheduleOnRN;
  var originalNativeRequestAnimationFrame:
    | ((callback: (timestamp: number) => void) => void)
    | undefined;
  var animationUpdatesRecordingStarted: boolean | undefined;
  var __nativeRequestAnimationFrame: (
    callback: (timestamp: number) => void
  ) => void;
  var _maybeFlushUIUpdatesQueue: () => void;
  var _getAnimationTimestamp: () => number;
  var __frameTimestamp: number | undefined;
  var _registriesLeakCheck: () => string;
  var _maybeFlushUIUpdatesQueue: () => void;
  var _updateProps: (operations: Operation[]) => void;
  var _notifyAboutProgress: (
    tag: number,
    value: Record<string, unknown>
  ) => void;
  var _obtainProp: (shadowNodeWrapper: unknown, propName: string) => string;
  var __stashSerializableForReload: (value: unknown) => void;
  var __takeSerializablesStashedForReload: () => object[];
  var __countLiveSerializablesTakenAfterReload: () => number;
  var _obtainMountedViewProps: (
    tag: number,
    presented: boolean
  ) => MountedViewProps | null;
  var _obtainCommittedTextAttributes: (tag: number) => string | null;
  var LayoutAnimationsManager: {
    start: LayoutAnimationStartFunction;
    stop: (tag: number) => void;
  };
  var originalLayoutAnimationsManager: {
    start: LayoutAnimationStartFunction;
    stop: (tag: number) => void;
  };
}
