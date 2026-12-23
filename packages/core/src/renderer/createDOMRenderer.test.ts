import { describe, it, expect, vi, beforeEach } from 'vitest';
import '../common/snapshotMatchers.js';
import type { CSSRulesByBucket } from '../types.js';
import { createDOMRenderer, defaultCompareContainerQueries } from './createDOMRenderer.js';

describe('createDOMRenderer', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
  });

  it('should apply filter for css rules for multiple buckets', async () => {
    const mediaQueryFilter = vi.fn().mockImplementation(cssRule => {
      return !cssRule.startsWith('@media');
    });
    const renderer = createDOMRenderer(document, { unstable_filterCSSRule: mediaQueryFilter });

    const cssRules: CSSRulesByBucket = {
      t: ['@media only screen and (max-width: 600px) { .bar: { background-color: red; } }'],
      d: ['.foo { background-color: red; }'],
    };

    renderer.insertCSSRules(cssRules);

    await expect(renderer).toMatchFormattedInlineSnapshot(`
      "/** bucket "d" {"data-priority":"0"} **/
      .foo {
        background-color: red;
      }"
    `);
  });

  it('should apply filter for css rules within single bucket', async () => {
    const mediaQueryFilter = vi.fn().mockImplementation(cssRule => {
      return !cssRule.startsWith('@media');
    });
    const renderer = createDOMRenderer(document, { unstable_filterCSSRule: mediaQueryFilter });

    const cssRules: CSSRulesByBucket = {
      t: [
        '@media only screen and (max-width: 600px) { .bar: { background-color: red; } }',
        '.foo { background-color: red; }',
      ],
    };

    renderer.insertCSSRules(cssRules);
    await expect(renderer).toMatchFormattedInlineSnapshot(`
      "/** bucket "t" {"data-priority":"0"} **/
      .foo {
        background-color: red;
      }"
    `);
  });

  it('applies custom attributes to elements', () => {
    const renderer = createDOMRenderer(document, {
      styleElementAttributes: {
        'foo-bar': 'baz',
        nonce: 'random',
      },
    });

    // CSS rules are redundant for this test, but they are necessary as they trigger style nodes creation
    const cssRules: CSSRulesByBucket = {
      d: ['.foo { color: red; }'],
      h: ['.foo:hover { color: blue; }'],
    };

    renderer.insertCSSRules(cssRules);

    expect(document.head.children).toMatchInlineSnapshot(`
      HTMLCollection [
        <style
          data-make-styles-bucket="d"
          data-priority="0"
          foo-bar="baz"
          nonce="random"
        />,
        <style
          data-make-styles-bucket="h"
          data-priority="0"
          foo-bar="baz"
          nonce="random"
        />,
      ]
    `);
  });

  it('handles "insertionPoint"', () => {
    const elementA = document.createElement('style');
    const elementB = document.createElement('style');

    elementA.setAttribute('data-test', 'A');
    elementB.setAttribute('data-test', 'B');

    document.head.appendChild(elementA);
    document.head.appendChild(elementB);

    const renderer = createDOMRenderer(document, {
      insertionPoint: elementA,
    });

    // CSS rules are redundant for this test, but they are necessary as they trigger style nodes creation
    const cssRules: CSSRulesByBucket = {
      d: ['.foo { color: red; }'],
      h: ['.foo:hover { color: blue; }'],
    };

    renderer.insertCSSRules(cssRules);

    expect(document.head.children).toMatchInlineSnapshot(`
      HTMLCollection [
        <style
          data-test="A"
        />,
        <style
          data-make-styles-bucket="d"
          data-priority="0"
        />,
        <style
          data-make-styles-bucket="h"
          data-priority="0"
        />,
        <style
          data-test="B"
        />,
      ]
    `);
  });

  describe('defaultCompareContainerQueries', () => {
    it('sorts min-width and min-height queries ascending across magnitudes', () => {
      const minWidths = [
        'globalMenu (min-width: 1024px)',
        'globalMenu (min-width: 480px)',
        'globalMenu (min-width: 640px)',
      ];
      expect([...minWidths].sort(defaultCompareContainerQueries)).toEqual([
        'globalMenu (min-width: 480px)',
        'globalMenu (min-width: 640px)',
        'globalMenu (min-width: 1024px)',
      ]);

      const minHeights = [
        '(min-height: 1000px)',
        '(min-height: 200px)',
        '(min-height: 600px)',
      ];
      expect([...minHeights].sort(defaultCompareContainerQueries)).toEqual([
        '(min-height: 200px)',
        '(min-height: 600px)',
        '(min-height: 1000px)',
      ]);
    });

    it('sorts max-width and max-height queries descending across magnitudes', () => {
      const maxWidths = [
        'metricsHero (max-width: 400px)',
        'metricsHero (max-width: 1000px)',
        'metricsHero (max-width: 600px)',
      ];
      expect([...maxWidths].sort(defaultCompareContainerQueries)).toEqual([
        'metricsHero (max-width: 1000px)',
        'metricsHero (max-width: 600px)',
        'metricsHero (max-width: 400px)',
      ]);

      const maxHeights = [
        'primary-nav (max-height: 96px)',
        'primary-nav (max-height: 1024px)',
        'primary-nav (max-height: 480px)',
      ];
      expect([...maxHeights].sort(defaultCompareContainerQueries)).toEqual([
        'primary-nav (max-height: 1024px)',
        'primary-nav (max-height: 480px)',
        'primary-nav (max-height: 96px)',
      ]);
    });

    it('converts em and rem units relative to px', () => {
      const queries = ['card (min-width: 64rem)', 'card (min-width: 640px)', 'card (min-width: 30em)'];
      expect([...queries].sort(defaultCompareContainerQueries)).toEqual([
        'card (min-width: 30em)',
        'card (min-width: 640px)',
        'card (min-width: 64rem)',
      ]);
    });

    it('falls back to lexicographical ordering when prefix, bound, or dimension differ', () => {
      expect(
        defaultCompareContainerQueries('alpha (min-width: 1024px)', 'beta (min-width: 480px)'),
      ).toBeLessThan(0);
      expect(defaultCompareContainerQueries('not-a-size-query', 'other-query')).toBeLessThan(0);
    });

    it('is used by default in createDOMRenderer while still respecting explicit comparators', () => {
      const defaultRenderer = createDOMRenderer(document);
      expect(
        defaultRenderer.compareContainerQueries('globalMenu (min-width: 1024px)', 'globalMenu (min-width: 640px)'),
      ).toBeGreaterThan(0);

      const customMedia = vi.fn((a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0));
      const inheritedRenderer = createDOMRenderer(document, { compareMediaQueries: customMedia });
      expect(inheritedRenderer.compareContainerQueries).toBe(customMedia);

      const customContainer = vi.fn((a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0));
      const explicitRenderer = createDOMRenderer(document, {
        compareMediaQueries: customMedia,
        compareContainerQueries: customContainer,
      });
      expect(explicitRenderer.compareContainerQueries).toBe(customContainer);
    });
  });
});
