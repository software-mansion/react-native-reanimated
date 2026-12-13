'use strict';
import { useCallback, useInsertionEffect, useRef } from 'react';

import type AnimatedComponent from './AnimatedComponent';

/**
 * React-native-svg hit-tests a shape only once a responder prop marked it
 * responsible, and accepts any truthy one. Returning false makes the shape
 * hit-testable without ever claiming the responder from its ancestors.
 */
export const svgHitTestResponder: (() => boolean) | undefined = () => false;

export function useRemovalReportRef() {
  const lastInstance = useRef<AnimatedComponent>(null);
  const keepLastInstance = useCallback((instance: AnimatedComponent | null) => {
    if (instance) {
      lastInstance.current = instance;
    }
  }, []);
  // React runs this cleanup on deletion. Suspense and Activity can hide a view without deleting it.
  useInsertionEffect(() => () => lastInstance.current?._reportRemoval(), []);
  return keepLastInstance;
}
