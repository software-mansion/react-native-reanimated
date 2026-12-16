import { diffTokens, tokenizeText } from '../src/component/textDiffing';

describe(tokenizeText, () => {
  it('splits words and keeps whitespace runs as tokens', () => {
    expect(tokenizeText('Hello  big world', 'words')).toEqual([
      'Hello',
      '  ',
      'big',
      ' ',
      'world',
    ]);
  });

  it('splits characters by grapheme cluster', () => {
    expect(
      tokenizeText(
        'a\u{1F44D}\u{1F3FD}\u{1F1F5}\u{1F1F1}e\u0301\u{1F469}\u200D\u{1F4BB}b',
        'characters'
      )
    ).toEqual([
      'a',
      '\u{1F44D}\u{1F3FD}',
      '\u{1F1F5}\u{1F1F1}',
      'e\u0301',
      '\u{1F469}\u200D\u{1F4BB}',
      'b',
    ]);
  });

  it('keeps combining marks of non-Latin scripts with their base', () => {
    expect(tokenizeText('\u0E01\u0E34\u0915\u093F', 'characters')).toEqual([
      '\u0E01\u0E34',
      '\u0915\u093F',
    ]);
  });

  it('returns no tokens for an empty string', () => {
    expect(tokenizeText('', 'words')).toEqual([]);
  });
});

describe(diffTokens, () => {
  it('compares equal-length character changes by position', () => {
    expect(
      diffTokens(
        ['3', '3', '6', '.', '1', '9'],
        ['3', '0', '9', '.', '7', '5'],
        'characters'
      )
    ).toEqual({
      newPositions: [0, -1, -1, 3, -1, -1],
      deleted: [1, 2, 4, 5],
      inserted: [1, 2, 4, 5],
    });
  });

  it('keeps identical sequences', () => {
    expect(diffTokens(['a', 'b'], ['a', 'b'], 'words')).toEqual({
      newPositions: [0, 1],
      deleted: [],
      inserted: [],
    });
  });

  it('reports a replaced token as deleted and inserted', () => {
    expect(
      diffTokens(['Hello', ' ', 'world'], ['Hello', ' ', 'there'], 'words')
    ).toEqual({ newPositions: [0, 1, -1], deleted: [2], inserted: [2] });
  });

  it('finds the longest common subsequence in the middle', () => {
    expect(
      diffTokens(['a', 'x', 'b', 'y', 'c'], ['a', 'b', 'z', 'c'], 'words')
    ).toEqual({
      newPositions: [0, -1, 1, -1, 3],
      deleted: [1, 3],
      inserted: [2],
    });
  });

  it('replaces the whole range between the shared start and end', () => {
    expect(
      diffTokens(['1', '2', '3', '4', '5'], ['1', '0', '3', '9', '5'], 'range')
    ).toEqual({
      newPositions: [0, -1, -1, -1, 4],
      deleted: [1, 2, 3],
      inserted: [1, 2, 3],
    });
  });

  it('handles insertions only', () => {
    expect(diffTokens(['a'], ['a', 'b', 'c'], 'words')).toEqual({
      newPositions: [0],
      deleted: [],
      inserted: [1, 2],
    });
  });

  it('handles deletions only', () => {
    expect(diffTokens(['a', 'b', 'c'], ['c'], 'words')).toEqual({
      newPositions: [-1, -1, 0],
      deleted: [0, 1],
      inserted: [],
    });
  });

  it('keeps a word rather than the whitespace around it', () => {
    const { newPositions } = diffTokens(
      ['red', ' ', 'blue', ' ', 'green'],
      ['one', ' ', 'two', ' ', 'red'],
      'words'
    );
    expect(newPositions[0]).toBe(4);
  });

  it.each([
    [199, 1],
    [200, -1],
  ])('with %i changed tokens, maps a shared one to %i', (length, position) => {
    const makeTokens = (name: string) =>
      Array.from({ length }, (_, i) => (i === 1 ? 'shared' : name + i));
    const { newPositions } = diffTokens(
      makeTokens('old'),
      makeTokens('new'),
      'words'
    );
    expect(newPositions[1]).toBe(position);
  });
});
