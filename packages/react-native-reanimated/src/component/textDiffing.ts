'use strict';

export type TextDiffing = 'words' | 'characters' | 'range';

const MAX_DIFF_TABLE_SIZE = 40000;

export function tokenizeText(text: string, diffing: TextDiffing): string[] {
  'worklet';
  const tokens =
    diffing === 'words'
      ? text.match(/\s+|\S+/g)
      : text.match(
          // Hermes has no `Intl.Segmenter`, so this is a short version of the Unicode regex:
          // https://www.unicode.org/reports/tr29/tr29-45.html#Regex_Definitions
          /(?:\p{Regional_Indicator}{2}|.)(?:[\p{M}\p{Grapheme_Extend}\p{Emoji_Modifier}]|\u200D\p{Extended_Pictographic}?)*/gsu
        );
  return tokens ?? [];
}

function isWhitespace(token: string): boolean {
  'worklet';
  return /^[\s\u200b]*$/.test(token);
}

export function diffTokens(
  oldTokens: string[],
  newTokens: string[],
  diffing: TextDiffing
) {
  'worklet';
  let start = 0;
  const sharedLength = Math.min(oldTokens.length, newTokens.length);
  while (start < sharedLength && oldTokens[start] === newTokens[start]) {
    start++;
  }
  let oldEnd = oldTokens.length;
  let newEnd = newTokens.length;
  while (
    oldEnd > start &&
    newEnd > start &&
    oldTokens[oldEnd - 1] === newTokens[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const rows = oldEnd - start;
  const columns = newEnd - start;
  const width = columns + 1;
  const positional = diffing === 'characters' && rows === columns;
  let lcs: Int32Array | undefined;
  if (
    !positional &&
    diffing !== 'range' &&
    rows &&
    columns &&
    (rows + 1) * width <= MAX_DIFF_TABLE_SIZE
  ) {
    lcs = new Int32Array((rows + 1) * width);
    for (let row = rows - 1; row >= 0; row--) {
      const weight = isWhitespace(oldTokens[start + row]) ? 0 : 1;
      for (let col = columns - 1; col >= 0; col--) {
        const cell = row * width + col;
        lcs[cell] =
          oldTokens[start + row] === newTokens[start + col]
            ? lcs[cell + width + 1] + weight
            : Math.max(lcs[cell + width], lcs[cell + 1]);
      }
    }
  }

  const newPositions = oldTokens.map((_, index) =>
    index < start ? index : index < oldEnd ? -1 : index - oldEnd + newEnd
  );
  let i = start;
  let j = start;
  while ((positional || lcs) && i < oldEnd && j < newEnd) {
    if (oldTokens[i] === newTokens[j]) {
      newPositions[i++] = j++;
    } else if (lcs) {
      const cell = (i - start) * width + j - start;
      if (lcs[cell + width] >= lcs[cell + 1]) {
        i++;
      } else {
        j++;
      }
    } else {
      i++;
      j++;
    }
  }
  const keptPositions = new Set(newPositions);
  return {
    newPositions,
    deleted: [...oldTokens.keys()].filter((index) => newPositions[index] < 0),
    inserted: [...newTokens.keys()].filter(
      (index) => !keptPositions.has(index)
    ),
  };
}
