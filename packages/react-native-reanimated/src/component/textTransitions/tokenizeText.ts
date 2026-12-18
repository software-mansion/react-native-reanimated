'use strict';

export type TextDiffing = 'words' | 'characters' | 'range';

export function tokenizeText(text: string, diffing: TextDiffing): string[] {
  'worklet';
  const tokens =
    diffing === 'words'
      ? text.match(/\s+|\S+/g)
      : text.match(
          // Hermes has no `Intl.Segmenter`, so this is a short version of the Unicode regex:
          // https://www.unicode.org/reports/tr29/tr29-45.html#Regex_Definitions
          /(?:\p{Regional_Indicator}{2}|[^])(?:[\p{M}\p{Grapheme_Extend}\p{Emoji_Modifier}]|\u200D\p{Extended_Pictographic}?)*/gu
        );
  return tokens ?? [];
}

export function isWhitespace(token: string): boolean {
  'worklet';
  return /^[\s\u200b]*$/.test(token);
}
