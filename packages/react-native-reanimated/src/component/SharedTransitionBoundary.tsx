'use strict';
import { StyleSheet } from 'react-native';

import REASharedTransitionBoundary from '../specs/SharedTransitionBoundaryProvider';

export interface SharedTransitionBoundaryProps {
  /**
   * Pass `true` only while the user sees this screen. With React Navigation,
   * pass the value of `useIsFocused()`.
   */
  isActive: boolean;
  children?: React.ReactNode;
}

/**
 * Marks one screen for shared element transitions. Each screen must be inside a
 * `SharedTransitionBoundary`. Without the boundaries, a `sharedTransitionTag`
 * alone does nothing.
 *
 * The boundary does not find out by itself if its screen is visible. You must
 * pass `isActive`.
 *
 * @see https://docs.swmansion.com/react-native-reanimated/docs/shared-element-transitions/screens-and-boundaries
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
