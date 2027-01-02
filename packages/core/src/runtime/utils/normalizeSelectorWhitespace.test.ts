import { describe, it, expect } from 'vitest';
import { normalizeSelectorWhitespace } from './normalizeSelectorWhitespace.js';

describe('normalizeSelectorWhitespace', () => {
  it('keeps single-line selectors unchanged', () => {
    expect(normalizeSelectorWhitespace('& .foo')).toBe('& .foo');
    expect(normalizeSelectorWhitespace('&:hover')).toBe('&:hover');
    expect(normalizeSelectorWhitespace('& .foo, & .bar')).toBe('& .foo, & .bar');
  });

  it('collapses newlines and runs of whitespace and trims', () => {
    expect(normalizeSelectorWhitespace('\n  & .item:hover,\n  & .item-selected\n')).toBe(
      '& .item:hover, & .item-selected',
    );
    expect(normalizeSelectorWhitespace('&   .foo')).toBe('& .foo');
  });
});
