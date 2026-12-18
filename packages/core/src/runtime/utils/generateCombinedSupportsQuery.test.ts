import { describe, expect, it } from 'vitest';
import { generateCombinedSupportsQuery } from './generateCombinedSupportsQuery.js';

describe('generateCombinedSupportsQuery', () => {
  it('returns the nested query when there is no current query', () => {
    expect(generateCombinedSupportsQuery('', 'not (display: grid)')).toBe('not (display: grid)');
  });

  it('joins conditions with "and"', () => {
    expect(generateCombinedSupportsQuery('(display: grid)', '(gap: 1px)')).toBe('(display: grid) and (gap: 1px)');
    expect(generateCombinedSupportsQuery('(display: grid) and (gap: 1px)', '(color: red)')).toBe(
      '(display: grid) and (gap: 1px) and (color: red)',
    );
  });

  it('wraps conditions that use "not" or "or"', () => {
    expect(generateCombinedSupportsQuery('(display: grid)', 'not (display: contents)')).toBe(
      '(display: grid) and (not (display: contents))',
    );
    expect(generateCombinedSupportsQuery('(display: grid) or (display: flex)', '(gap: 1px)')).toBe(
      '((display: grid) or (display: flex)) and (gap: 1px)',
    );
  });

  it('does not wrap conditions that are already wrapped', () => {
    expect(generateCombinedSupportsQuery('((display: grid) or (display: flex))', '(not (gap: 1px))')).toBe(
      '((display: grid) or (display: flex)) and (not (gap: 1px))',
    );
  });
});
