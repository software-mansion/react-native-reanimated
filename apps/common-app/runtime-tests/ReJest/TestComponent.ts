import { findNodeHandle } from 'react-native';

import {
  getComparator,
  getComparisonModeForProp,
} from './matchers/Comparators';
import RuntimeTestObserver from './native/NativeRuntimeTestObserver';
import type { ComponentRef, MountedViewProps, ValidPropNames } from './types';
import { getShadowNodeWrapperFromRef, getViewProp } from './utils/getViewProp';
import { runOnUIBlocking } from './utils/runOnUIBlocking';
import { commitsSynchronousProps } from './utils/synchronousProps';

export class TestComponent {
  constructor(private ref: ComponentRef) {
    this.ref = ref;
  }

  public getStyle(propName: string) {
    return this.ref.current?.props.style[propName];
  }

  public async getAnimatedStyle(propName: ValidPropNames): Promise<string> {
    const tag = findNodeHandle(this.ref.current) ?? -1;
    return getViewProp(tag, propName, this.ref.current);
  }

  public async getMountedViewProps(): Promise<MountedViewProps | null> {
    const tag = this.getTag();
    return runOnUIBlocking(() => {
      'worklet';
      return global._obtainMountedViewProps(tag, false);
    });
  }

  public async getSynchronousProp(propName: 'opacity' | 'backgroundColor') {
    if (!commitsSynchronousProps()) {
      return (await this.getMountedViewProps())?.[propName];
    }
    if (!this.ref.current) {
      throw new Error(`Cannot read ${propName} from an unmounted component`);
    }
    const tag = this.getTag();
    const shadowNode = getShadowNodeWrapperFromRef(this.ref.current);
    const { mounted, shadowTree } = await runOnUIBlocking(() => {
      'worklet';
      return {
        mounted: global._obtainMountedViewProps(tag, false)?.[propName],
        shadowTree: global._obtainProp(shadowNode, propName),
      };
    });
    const matches = getComparator(getComparisonModeForProp(propName));
    if (!matches(mounted, shadowTree)) {
      throw new Error(
        `${propName} on view ${tag}: mounted view ${String(mounted)}, ShadowTree ${shadowTree}`
      );
    }
    return shadowTree;
  }

  /**
   * Reads the props on screen. On iOS, `getMountedViewProps` returns an
   * animation's target as soon as Core Animation starts the animation.
   */
  public async getPresentedViewProps(): Promise<MountedViewProps | null> {
    const tag = this.getTag();
    return runOnUIBlocking(() => {
      'worklet';
      return global._obtainMountedViewProps(tag, true);
    });
  }

  /**
   * Reads the committed text style of this `Text` and of each `Text` nested in
   * it, as a string that changes whenever one of them changes.
   */
  public async getCommittedTextAttributes(): Promise<string | null> {
    const tag = this.getTag();
    return runOnUIBlocking(() => {
      'worklet';
      return global._obtainCommittedTextAttributes(tag);
    });
  }

  public getTransformObservation() {
    if (!RuntimeTestObserver) {
      throw new Error(
        'RuntimeTestObserver requires a FabricExample runtime-test build'
      );
    }
    return RuntimeTestObserver.observeTransform(this.getTag());
  }

  public getTextInputObservation() {
    if (!RuntimeTestObserver) {
      throw new Error(
        'RuntimeTestObserver requires a FabricExample runtime-test build'
      );
    }
    return RuntimeTestObserver.observeTextInput(this.getTag());
  }

  public getTag() {
    return findNodeHandle(this.ref.current) ?? -1;
  }
}
