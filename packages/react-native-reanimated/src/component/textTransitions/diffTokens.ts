'use strict';

import type { TextDiffing } from './tokenizeText';
import { isWhitespace } from './tokenizeText';

const MAX_TABLE_SIZE = 40000;

function matchByPosition(oldTokens: string[], newTokens: string[]): number[] {
  'worklet';
  return oldTokens.map((token, index) =>
    token === newTokens[index] ? index : -1
  );
}

function matchByContent(oldTokens: string[], newTokens: string[]): number[] {
  'worklet';
  const matches = oldTokens.map(() => -1);
  const width = newTokens.length + 1;
  const tableSize = (oldTokens.length + 1) * width;
  if (tableSize > MAX_TABLE_SIZE) {
    return matches;
  }

  const matchedWords = new Int32Array(tableSize);
  for (let row = oldTokens.length - 1; row >= 0; row--) {
    const weight = isWhitespace(oldTokens[row]) ? 0 : 1;
    for (let col = newTokens.length - 1; col >= 0; col--) {
      const cell = row * width + col;
      matchedWords[cell] =
        oldTokens[row] === newTokens[col]
          ? matchedWords[cell + width + 1] + weight
          : Math.max(matchedWords[cell + width], matchedWords[cell + 1]);
    }
  }

  let row = 0;
  let col = 0;
  while (row < oldTokens.length && col < newTokens.length) {
    const cell = row * width + col;
    if (oldTokens[row] === newTokens[col]) {
      matches[row++] = col++;
    } else if (matchedWords[cell + width] >= matchedWords[cell + 1]) {
      row++;
    } else {
      col++;
    }
  }
  return matches;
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

  let matches: number[] = [];
  if (diffing !== 'range') {
    const matchTokens =
      diffing === 'characters' && oldEnd === newEnd
        ? matchByPosition
        : matchByContent;
    matches = matchTokens(
      oldTokens.slice(start, oldEnd),
      newTokens.slice(start, newEnd)
    );
  }

  const newPositions = oldTokens.map((_, index) => {
    if (index < start) {
      return index;
    }
    if (index >= oldEnd) {
      return index - oldEnd + newEnd;
    }
    const match = matches[index - start] ?? -1;
    return match < 0 ? -1 : start + match;
  });
  const keptPositions = new Set(newPositions);
  return {
    newPositions,
    deleted: [...oldTokens.keys()].filter((index) => newPositions[index] < 0),
    inserted: [...newTokens.keys()].filter(
      (index) => !keptPositions.has(index)
    ),
  };
}
