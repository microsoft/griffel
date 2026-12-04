/**
 * "not" and "or" can't be mixed with "and" on the same level, so conditions that use them have to be wrapped.
 */
function wrapCondition(condition: string): string {
  let topLevel = '';
  let depth = 0;

  for (const char of condition) {
    if (char === '(') {
      depth++;
    } else if (char === ')') {
      depth--;
    } else if (depth === 0) {
      topLevel += char;
    }
  }

  return /^not\b|\bor\b/i.test(topLevel.trim()) ? `(${condition})` : condition;
}

export function generateCombinedSupportsQuery(currentSupportsQuery: string, nestedSupportsQuery: string): string {
  if (currentSupportsQuery.length === 0) {
    return nestedSupportsQuery;
  }

  return `${wrapCondition(currentSupportsQuery)} and ${wrapCondition(nestedSupportsQuery)}`;
}
