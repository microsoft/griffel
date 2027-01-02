/**
 * Collapses runs of whitespace (including newlines) in a raw selector key and
 * trims it, so a selector written across several lines in an object literal
 * matches its single-line equivalent and produces valid CSS.
 *
 * Must only be applied to the original object key, never to a derived selector
 * fragment (e.g. the result of `normalizeNestedProperty`), whose leading space
 * may be a significant descendant combinator.
 *
 * @example
 *   "\n  & .foo,\n  & .bar\n" => "& .foo, & .bar"
 */
export function normalizeSelectorWhitespace(property: string): string {
  return property.replace(/\s+/g, ' ').trim();
}
