'use strict';
import type { UnknownRecord } from '../../../common';
import type { ShadowNodeWrapper } from '../../../commonTypes';
import type {
  CSSTransitionProperties,
  ICSSTransitionsManager,
} from '../../types';
import { deepEqual } from '../../utils';
import { normalizeCSSTransitionProperties } from '../normalization';
import { runCSSTransition, unregisterCSSTransition } from '../proxy';
import type {
  CSSTransitionConfig,
  NormalizedCSSTransitionConfig,
} from '../types';

export default class CSSTransitionsManager implements ICSSTransitionsManager {
  private readonly viewTag: number;
  private readonly shadowNodeWrapper: ShadowNodeWrapper;

  // All props from the previous update
  private prevProps: UnknownRecord | null = null;
  // Stores all properties for which transition was triggered before
  // and which haven't been cleaned up yet (null if no transition was attached before)
  private propsWithTransitions = new Set<string>();
  // Indicates whether a CSS transition is currently attached to the view
  private hasTransition = false;
  private appliedEventMask = 0;
  // Output property -> the transition property that produced it (e.g. rowGap -> gap).
  private propSources: Record<string, string> = {};

  constructor(shadowNodeWrapper: ShadowNodeWrapper, viewTag: number) {
    this.viewTag = viewTag;
    this.shadowNodeWrapper = shadowNodeWrapper;
  }

  /**
   * @returns Whether this update detached a running transition (its props were
   *   removed, or normalized to an empty config, e.g. when duration is 0).
   */
  update(
    transitionProperties: CSSTransitionProperties | null,
    nextStyle?: UnknownRecord,
    eventMask = 0,
    sourceKeys: Record<string, string> = {}
  ): boolean {
    const transitionConfig =
      transitionProperties &&
      normalizeCSSTransitionProperties(transitionProperties);
    // Keep earlier sources too, so a property that left the style is still matched.
    this.propSources = { ...this.propSources, ...sourceKeys };

    const nextProps = nextStyle ?? {};
    const prevProps = this.prevProps;
    // Only a real style snapshot can serve as a baseline. Keeping the empty
    // stand-in the caller passes when it builds none would make a later attach
    // diff every property against undefined, animating it from its default.
    this.prevProps = nextStyle ?? null;

    // If there were no previous props, the view is just mounted so we
    // don't trigger any transitions yet. Also, when there is no transition
    // config, we don't trigger any transitions.
    if (!prevProps || !transitionConfig) {
      if (this.hasTransition) {
        this.detach();
        return true;
      }
      return false;
    }

    // Trigger transition for changed properties only
    const config = this.processTransitionConfig(
      prevProps,
      nextProps,
      transitionConfig
    );

    if (Object.keys(config).length) {
      this.appliedEventMask = eventMask;
      runCSSTransition(this.shadowNodeWrapper, config, eventMask);
      this.hasTransition = true;
    } else if (this.hasTransition && eventMask !== this.appliedEventMask) {
      // Only the mask changed, but the native side still has to learn about it.
      this.appliedEventMask = eventMask;
      runCSSTransition(this.shadowNodeWrapper, {}, eventMask);
    }

    return false;
  }

  unmountCleanup(): void {
    // noop
  }

  private detach() {
    unregisterCSSTransition(this.viewTag);
    this.propsWithTransitions.clear();
    this.hasTransition = false;
    this.appliedEventMask = 0;
  }

  private processTransitionConfig(
    oldProps: UnknownRecord,
    newProps: UnknownRecord,
    newTransitionConfig: NormalizedCSSTransitionConfig
  ): CSSTransitionConfig {
    const result: CSSTransitionConfig = {};

    const specificProperties = newTransitionConfig.specificProperties;

    // The transitionProperty names the user wrote, which the built props may rename or expand.
    const sourceOf = (property: string) =>
      this.propSources[property] ?? property;

    const isAllowedProperty = (property: string) =>
      !specificProperties || specificProperties.has(sourceOf(property));

    const getPropertySettings = (property: string) =>
      newTransitionConfig.settings[sourceOf(property)] ??
      newTransitionConfig.settings.all;

    const triggerTransition = (property: string) => {
      result[property] = {
        ...getPropertySettings(property),
        value: [oldProps[property], newProps[property]],
      };
      this.propsWithTransitions.add(property);
    };

    // Get property changes which we want to trigger transitions for
    for (const key in newProps) {
      if (isAllowedProperty(key) && !deepEqual(newProps[key], oldProps[key])) {
        triggerTransition(key);
      }
    }

    // Cancel transitions of properties that are no longer allowed. A property
    // transitioning to or from `undefined` is a key of neither style snapshot,
    // so the running transitions are checked instead of the old props.
    for (const key of this.propsWithTransitions) {
      if (!isAllowedProperty(key)) {
        result[key] = null;
        this.propsWithTransitions.delete(key);
      }
    }

    // Allowed properties removed from props transition to undefined
    // (the default value for the property).
    for (const key in oldProps) {
      if (isAllowedProperty(key) && !(key in newProps)) {
        triggerTransition(key);
      }
    }

    return result;
  }
}
