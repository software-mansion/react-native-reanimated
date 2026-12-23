'use strict';
import { StyleSheet } from 'react-native';

import REASharedTransitionBoundary from '../specs/SharedTransitionBoundaryProvider';

export interface SharedTransitionBoundaryProps {
  /**
   * Pass `true` only while the user sees the content of this boundary. With
   * React Navigation, pass the value of `useIsFocused()`. Only one boundary
   * should be active at a time.
   */
  isActive: boolean;
  children?: React.ReactNode;
}

/**
 * Groups the views that show together, most often one screen. A shared element
 * transition runs between two boundaries, when the active boundary changes.
 * Without the boundaries, a `sharedTransitionTag` alone does nothing.
 *
 * The boundary does not find out by itself if its content is visible. You must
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
