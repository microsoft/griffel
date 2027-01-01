import { compileCSSRules } from './compileCSSRules.js';
import { hyphenateProperty } from './utils/hyphenateProperty.js';
import { normalizeNestedProperty } from './utils/normalizeNestedProperty.js';
import type { AtRules } from './utils/types.js';

export interface CompileAtomicCSSOptions {
  className: string;
  selectors: string[];

  property: string;
  value: number | string | Array<number | string>;

  rtlClassName?: string;
  rtlProperty?: string;
  rtlValue?: number | string | Array<number | string>;
}

const CSS_WHITESPACE = /[ \t\n\r\f]/;

/**
 * Prefix each selector in a list with & without changing descendant combinators.
 *
 * @example
 *   ":hover" => "&:hover"
 *   " :hover" => "& :hover"
 *   ":hover,:focus" => "&:hover,&:focus"
 *   " :hover, :focus" => "& :hover,& :focus"
 */
export function normalizePseudoSelector(pseudoSelector: string): string {
  const selector = normalizeNestedProperty(pseudoSelector);
  if (!selector.includes(',')) {
    return '&' + selector;
  }

  let result = '&';
  let start = 0;
  let insertAt = 0;
  let depth = 0;
  let quote = '';

  for (let i = 0; i < selector.length; i++) {
    const char = selector[i];

    if (!quote && char === '/' && selector[i + 1] === '*') {
      const end = selector.indexOf('*/', i + 2);
      if (end === -1) {
        break;
      }
      i = end + 1;
      continue;
    }

    // Look past whitespace and comments for an explicit &, but insert a missing & right after the comma.
    if (insertAt && !CSS_WHITESPACE.test(char)) {
      if (char !== '&' && char !== ',') {
        result += selector.slice(start, insertAt) + '&';
        start = insertAt;
      }
      insertAt = 0;
    }

    if (char === '\\') {
      i++;
    } else if (quote) {
      if (char === quote) {
        quote = '';
      }
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '(' || char === '[') {
      depth++;
    } else if (depth > 0 && (char === ')' || char === ']')) {
      depth--;
    } else if (char === ',' && depth === 0) {
      insertAt = i + 1;
    }
  }

  return result + selector.slice(start);
}

function createCSSDeclaration(cssDeclaration: string, pseudos: string[]): string {
  return pseudos.reduceRight((acc, selector) => `${normalizePseudoSelector(selector)} { ${acc} }`, cssDeclaration);
}

export function compileAtomicCSSRule(
  options: CompileAtomicCSSOptions,
  atRules: AtRules,
): [string? /* ltr definition */, string? /* rtl definition */] {
  const { className, selectors, property, rtlClassName, rtlProperty, rtlValue, value } = options;
  const { container, layer, media, scope, supports } = atRules;

  const classNameSelector = `.${className}`;
  const cssDeclaration = Array.isArray(value)
    ? `${value.map(v => `${hyphenateProperty(property)}: ${v}`).join(';')};`
    : `${hyphenateProperty(property)}: ${value};`;

  // Under @scope, the rule body is anchored on :scope (the spec-defined
  // alias for the scope root set via the (.className) prelude). @scope
  // wraps innermost so outer at-rules (@media, @supports, etc.) compose
  // around it. Separate blocks for LTR and RTL because the prelude
  // references the direction-specific atomic class.
  const ltrBody = createCSSDeclaration(cssDeclaration, selectors);
  let cssRule = scope
    ? `@scope (${classNameSelector}) ${scope} { :scope{${ltrBody}} }`
    : `${classNameSelector}{${ltrBody}}`;

  if (rtlProperty && rtlClassName) {
    const rtlClassNameSelector = `.${rtlClassName}`;
    const rtlCSSDeclaration = Array.isArray(rtlValue)
      ? `${rtlValue.map(v => `${hyphenateProperty(rtlProperty)}: ${v}`).join(';')};`
      : `${hyphenateProperty(rtlProperty)}: ${rtlValue};`;

    const rtlBody = createCSSDeclaration(rtlCSSDeclaration, selectors);
    cssRule += scope
      ? `@scope (${rtlClassNameSelector}) ${scope} { :scope{${rtlBody}} }`
      : `${rtlClassNameSelector}{${rtlBody}}`;
  }

  if (media) {
    cssRule = `@media ${media} { ${cssRule} }`;
  }
  if (layer) {
    cssRule = `@layer ${layer} { ${cssRule} }`;
  }
  if (supports) {
    cssRule = `@supports ${supports} { ${cssRule} }`;
  }
  if (container) {
    cssRule = `@container ${container} { ${cssRule} }`;
  }

  return compileCSSRules(cssRule, true) as [string?, string?];
}
