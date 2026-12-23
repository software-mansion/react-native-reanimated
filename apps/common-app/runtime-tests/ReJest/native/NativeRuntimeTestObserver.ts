import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type TextInputObservation = {
  accessibilityLabel: string | null;
  /** Android only. Counts native accessibilityLabel setter calls. */
  labelSetterCalls: number | null;
  /**
   * Android only. iOS returns null because this observer does not read the
   * color.
   */
  placeholderTextColor: string | null;
};

/** The origin of the view on the screen, without its own transform. */
export type ScreenLocation = {
  x: number;
  y: number;
};

export type TransformObservation = {
  width: number;
  translateX: number;
  /**
   * The 4x4 matrix in the layout of React Native. Android gives only the 2D
   * part: translation, scale and rotation about z.
   */
  matrix: ReadonlyArray<number>;
};

/** The frame is in the window. The opacity includes the ancestor opacities. */
export type PresentedFrame = {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  inContainerTransition: boolean;
};

/** A Remove that the iOS mounting layer applied. */
export type UnmountObservation = {
  parentTag: number;
  childTag: number;
};

export interface Spec extends TurboModule {
  emitScreenTransitionProgress(
    tag: CodegenTypes.Int32,
    progress: number,
    closing: boolean,
    goingForward: boolean
  ): Promise<void>;

  emitScreenGestureCancel(tag: CodegenTypes.Int32): Promise<void>;

  /** Returns null when the parent of the mounted view is not a React view. */
  observeParent(tag: CodegenTypes.Int32): Promise<number | null>;

  observeLocationOnScreen(
    tag: CodegenTypes.Int32
  ): Promise<ScreenLocation | null>;

  observeTransform(
    tag: CodegenTypes.Int32
  ): Promise<TransformObservation | null>;

  /**
   * IOS only. The font size of the first character that the mounted Text draws.
   * Android returns null.
   */
  observeFontSize(tag: CodegenTypes.Int32): Promise<number | null>;

  observeTextInput(
    tag: CodegenTypes.Int32
  ): Promise<TextInputObservation | null>;

  /**
   * IOS only. Moves the native view between the mounted view and its React
   * parent down by `y`. The screen shows `presentedY` until the next call, as
   * during a Core Animation animation.
   */
  translateNativeParent(
    tag: CodegenTypes.Int32,
    y: number,
    presentedY: number
  ): Promise<void>;

  /** IOS only. The display link that takes the samples can skip frames. */
  startFrameRecording(tags: ReadonlyArray<CodegenTypes.Int32>): Promise<void>;

  /** An entry is null when its view is not in a window. Android returns null. */
  takeFrameRecording(): Promise<ReadonlyArray<
    ReadonlyArray<PresentedFrame | null>
  > | null>;

  startUnmountRecording(): Promise<void>;

  /** Returns the Removes since the start in mount order. Android returns null. */
  takeUnmountRecording(): Promise<ReadonlyArray<UnmountObservation> | null>;

  /** IOS only. Starts a surface that is not in a window. Gives its root tag. */
  startSurface(moduleName: string): Promise<CodegenTypes.Int32>;

  /** IOS only. */
  stopSurface(rootTag: CodegenTypes.Int32): Promise<void>;

  /** IOS only. Also true for a view that is not in a window. */
  hasComponentView(tag: CodegenTypes.Int32): Promise<boolean>;

  pauseHost(): Promise<void>;

  resumeHost(): Promise<void>;

  startHeadlessTask(taskKey: string): Promise<CodegenTypes.Int32>;

  waitForHeadlessTaskFinish(taskId: CodegenTypes.Int32): Promise<void>;

  delay(milliseconds: CodegenTypes.Int32): Promise<void>;

  /**
   * Resolves after the UI thread has mounted the React commits made before the
   * call.
   */
  waitForMount(): Promise<void>;

  hasCurrentActivity(): Promise<boolean>;
}

export default TurboModuleRegistry.get<Spec>('RuntimeTestObserver');
