import type { ResolvedConfig } from 'vite';
import type { ResolverFactoryOptions } from './createResolverFactory.mjs';

/** Vite always adds RegExp aliases for "@vite/env" & "@vite/client", these modules are never used in styles. */
function isViteInternalAlias(find: RegExp): boolean {
  return find.source.includes('@vite\\/');
}

/**
 * Converts `resolve.alias` of a resolved Vite config to the format used by "oxc-resolver".
 *
 * Vite normalizes both forms of `resolve.alias` (an object & an array) to an array. "oxc-resolver" supports only
 * strings as keys, so aliases with a RegExp are returned separately.
 */
export function toResolverAlias(
  viteAliases: ResolvedConfig['resolve']['alias'],
  root: string,
): { alias: ResolverFactoryOptions['alias']; skippedAliases: RegExp[] } {
  const alias = new Map<string, string[]>();
  const skippedAliases: RegExp[] = [];

  for (const { find, replacement } of viteAliases) {
    if (typeof find !== 'string') {
      if (!isViteInternalAlias(find)) {
        skippedAliases.push(find);
      }

      continue;
    }

    // The first matching alias wins in Vite
    if (alias.has(find)) {
      continue;
    }

    // Vite resolves "/src" from the project root first and then as an absolute path
    const isRootRelative = replacement.startsWith('/') && !replacement.startsWith(root + '/');

    alias.set(find, isRootRelative ? [root + replacement, replacement] : [replacement]);
  }

  return { alias: alias.size > 0 ? Object.fromEntries(alias) : undefined, skippedAliases };
}
