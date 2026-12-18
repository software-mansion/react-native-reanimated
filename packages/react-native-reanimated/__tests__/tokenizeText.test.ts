import { tokenizeText } from '../src/component/textTransitions/tokenizeText';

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
