import { splitSearchWords } from './member-search.js';

describe('splitSearchWords', () => {
  it('returns a single word as it is', () => {
    expect(splitSearchWords('anna')).toEqual(['anna']);
  });

  it('splits on spaces', () => {
    expect(splitSearchWords('anna nowak')).toEqual(['anna', 'nowak']);
  });

  it('splits on any whitespace and treats a run as one separator', () => {
    expect(splitSearchWords('anna \t\n  nowak')).toEqual(['anna', 'nowak']);
  });

  it('ignores whitespace at the ends', () => {
    expect(splitSearchWords('  anna nowak ')).toEqual(['anna', 'nowak']);
  });

  it('returns no words for blank text', () => {
    expect(splitSearchWords('   ')).toEqual([]);
  });

  it('keeps %, _, \\ and U+FF05 inside words', () => {
    expect(splitSearchWords('100% a_b \\ \uFF05')).toEqual([
      '100%',
      'a_b',
      '\\',
      '\uFF05',
    ]);
  });
});
