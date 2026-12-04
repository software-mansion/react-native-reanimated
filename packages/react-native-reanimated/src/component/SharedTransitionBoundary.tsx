'use strict';
import { StyleSheet } from 'react-native';

import REASharedTransitionBoundary from '../specs/SharedTransitionBoundaryProvider';

export interface SharedTransitionBoundaryProps {
  isActive: boolean;
  children?: React.ReactNode;
}

/**
 * Marks one screen for shared element transitions. Each screen must be inside a
 * `SharedTransitionBoundary`. Without the boundaries, a `sharedTransitionTag`
 * alone does nothing.
 *
 * `isActive` is `true` only on the screen that the user sees. With React
 * Navigation, `isActive` is the value of `useIsFocused()`.
 *
 * @see https://docs.swmansion.com/react-native-reanimated/docs/shared-element-transitions/overview
 */
export function SharedTransitionBoundary({
  isActive,
  children,
}: SharedTransitionBoundaryProps) {
  return (
    <REASharedTransitionBoundary
      style={styles.contents}
      isActive={isActive}
      pointerEvents="box-none">
      {children}
    </REASharedTransitionBoundary>
  );
}

// is-tree-shakable-suppress
const styles = StyleSheet.create({
  contents: {
    overflow: 'visible',
    display: 'contents',
  },
});
