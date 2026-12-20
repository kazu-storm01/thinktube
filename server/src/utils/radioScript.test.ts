import { describe, expect, it } from 'vitest';
import { parseRadioScript } from './radioScript';

describe('parseRadioScript', () => {
  it('accepts a script with one bridge per video boundary', () => {
    expect(parseRadioScript({
      opening: '始めます。',
      bridges: ['続いて二本目です。'],
      closing: '以上です。',
    }, 2)).toEqual({
      opening: '始めます。',
      bridges: ['続いて二本目です。'],
      closing: '以上です。',
    });
  });

  it('rejects an incorrect bridge count', () => {
    expect(parseRadioScript({
      opening: '始めます。',
      bridges: [],
      closing: '以上です。',
    }, 2)).toBeNull();
  });

  it('rejects empty speech text', () => {
    expect(parseRadioScript({
      opening: '',
      bridges: [],
      closing: '以上です。',
    }, 1)).toBeNull();
  });
});
