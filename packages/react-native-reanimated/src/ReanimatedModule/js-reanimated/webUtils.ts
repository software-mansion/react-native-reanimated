'use strict';

// eslint-disable-next-line n/no-unpublished-import
import { StyleSheet } from 'react-native-web';

// Returns [className, inlineDOMStyle]
type ResolveStyle = (
  style: Record<string, unknown>,
  options: { writingDirection?: 'ltr' | 'rtl' | undefined }
) => [string, Record<string, unknown> | null | undefined, ...unknown[]];

// react-native-web 0.22 has StyleSheet.resolve, 0.21 has StyleSheet()
const resolveStyle =
  (StyleSheet as unknown as { resolve?: ResolveStyle }).resolve ??
  (StyleSheet as unknown as ResolveStyle);

export const createReactDOMStyle = (
  style: Record<string, unknown>,
  writingDirection?: 'ltr' | 'rtl'
): Record<string, unknown> =>
  resolveStyle(style, { writingDirection })[1] ?? {};
