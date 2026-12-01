'use strict';
import { findHostInstance } from '../platform-specific/findHostInstance';
import { findNodeHandle } from '../platformFunctions/findNodeHandle';
import { WorkletEventHandler } from '../WorkletEventHandler';
import type {
  AnimatedComponentRef,
  INativeEventsManager,
  InitialComponentProps,
  ManagedAnimatedComponent,
} from './commonTypes';
import { has } from './utils';

export class NativeEventsManager implements INativeEventsManager {
  readonly #managedComponent: ManagedAnimatedComponent;
  readonly #componentOptions?: ComponentOptions;
  #eventViewTag = -1;
  #registeredProps: ManagedAnimatedComponent['props'];

  constructor(component: ManagedAnimatedComponent, options?: ComponentOptions) {
    this.#managedComponent = component;
    this.#registeredProps = component.props;
    this.#componentOptions = options;
    this.#eventViewTag = this.getEventViewTag();
  }

  public attachEvents() {
    this.#registeredProps = this.#managedComponent.props;
    if (this.#eventViewTag === -1) {
      return;
    }
    executeForEachEventHandler(this.#registeredProps, (key, handler) => {
      handler.registerForEvents(this.#eventViewTag, key);
    });
  }

  public detachEvents() {
    executeForEachEventHandler(this.#registeredProps, (key, handler) => {
      handler.unregisterFromEvents(this.#eventViewTag, key);
    });
  }

  public updateEvents(prevProps = this.#registeredProps) {
    this.#registeredProps = this.#managedComponent.props;
    const computedEventTag = this.getEventViewTag(true);
    // If the event view tag changes, we need to completely re-mount all events
    if (this.#eventViewTag !== computedEventTag) {
      // Remove all bindings from previous props that ran on the old viewTag
      executeForEachEventHandler(prevProps, (key, handler) => {
        handler.unregisterFromEvents(this.#eventViewTag, key);
      });
      // We don't need to unregister from current (new) props, because their events weren't registered yet
      // Replace the view tag
      this.#eventViewTag = computedEventTag;
      // Attach the events with a new viewTag
      this.attachEvents();
      return;
    }

    if (this.#eventViewTag === -1) {
      return;
    }

    executeForEachEventHandler(prevProps, (key, prevHandler) => {
      if (
        shouldUnregisterPreviousHandler(this.#registeredProps[key], prevHandler)
      ) {
        prevHandler.unregisterFromEvents(this.#eventViewTag, key);
      }
    });

    executeForEachEventHandler(this.#registeredProps, (key, handler) => {
      if (shouldRegisterCurrentHandler(prevProps[key], handler)) {
        handler.registerForEvents(this.#eventViewTag, key);
      }
    });
  }

  private getEventViewTag(componentUpdate: boolean = false) {
    // Get the tag for registering events - since the event emitting view can be nested inside the main component
    const componentAnimatedRef = this.#managedComponent
      ._componentRef as AnimatedComponentRef & { __nativeTag?: number };
    if (componentAnimatedRef?.getScrollableNode) {
      /*
        In most cases, getScrollableNode() returns a view tag, and findNodeHandle is not required. 
        However, to cover more exotic list cases, we will continue to use findNodeHandle 
        for consistency. For numerical values, findNodeHandle should return the value immediately, 
        as documented here: https://github.com/facebook/react/blob/91061073d57783c061889ac6720ef1ab7f0c2149/packages/react-native-renderer/src/ReactNativePublicCompat.js#L113
      */
      const scrollableNode = componentAnimatedRef.getScrollableNode();
      if (typeof scrollableNode === 'number') {
        return scrollableNode;
      }
      return findNodeHandle(scrollableNode) ?? -1;
    }
    if (this.#componentOptions?.setNativeProps) {
      // This case ensures backward compatibility with components that
      // have their own setNativeProps method passed as an option.
      return this.#managedComponent.getComponentViewTag();
    }
    if (!componentUpdate) {
      // On the first render of a component, we may already receive a resolved view tag.
      return this.#managedComponent.getComponentViewTag();
    }
    if (componentAnimatedRef?.__nativeTag) {
      return componentAnimatedRef.__nativeTag ?? -1;
    }
    /*
      When a component is updated, a child could potentially change and have a different
      view tag. This can occur with a GestureDetector component.
    */
    if (!componentAnimatedRef) {
      return -1;
    }
    return (
      findHostInstance(this.#managedComponent)?.__nativeTag ??
      findNodeHandle(componentAnimatedRef) ??
      -1
    );
  }
}

function executeForEachEventHandler(
  props: ManagedAnimatedComponent['props'],
  callback: (
    key: string,
    handler: InstanceType<typeof WorkletEventHandler>
  ) => void
) {
  for (const key in props) {
    const prop = props[key];
    if (isWorkletEventHandler(prop)) {
      callback(key, prop.workletEventHandler);
    }
  }
}

function shouldUnregisterPreviousHandler(
  currentProp: unknown,
  previousHandler: WorkletEventHandlerHolder['workletEventHandler']
) {
  return (
    !isWorkletEventHandler(currentProp) ||
    currentProp.workletEventHandler !== previousHandler
  );
}

function shouldRegisterCurrentHandler(
  previousProp: unknown,
  currentHandler: WorkletEventHandlerHolder['workletEventHandler']
) {
  return (
    !isWorkletEventHandler(previousProp) ||
    previousProp.workletEventHandler !== currentHandler
  );
}

function isWorkletEventHandler(
  prop: unknown
): prop is WorkletEventHandlerHolder {
  return (
    has('workletEventHandler', prop) &&
    prop.workletEventHandler instanceof WorkletEventHandler
  );
}

type ComponentOptions = {
  setNativeProps?: (
    ref: AnimatedComponentRef,
    props: InitialComponentProps
  ) => void;
};

type WorkletEventHandlerHolder = {
  workletEventHandler: InstanceType<typeof WorkletEventHandler>;
};
