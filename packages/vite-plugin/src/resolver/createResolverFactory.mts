import { ResolverFactory, type NapiResolveOptions } from 'oxc-resolver';
import type { TransformResolver } from '@griffel/transform';
import * as path from 'node:path';

function isCJSOnlyPackage(id: string): boolean {
  return id === 'tslib' || id.startsWith('@babel/runtime') || id.startsWith('@swc/helpers');
}

function matchesAlias(id: string, find: string): boolean {
  return id === find || id.startsWith(find + '/');
}

const RESOLVE_OPTIONS_DEFAULTS: NapiResolveOptions = {
  conditionNames: ['require'],
  extensions: ['.js', '.jsx', '.cjs', '.mjs', '.ts', '.tsx', '.json'],
};

/**
 * Creates a resolver used to resolve imports inside modules that are evaluated during the transform.
 *
 * ⚠ Vite's own resolver (`this.resolve()`) is asynchronous, while the Griffel transform is synchronous, so an
 * independent resolver is used instead. `alias` from the Vite config is passed in to keep custom aliases working.
 */
export function createResolverFactory(): TransformResolverFactory {
  return function (options: ResolverFactoryOptions = {}): TransformResolver {
    const { alias } = options;

    const cjsResolver = new ResolverFactory({
      ...RESOLVE_OPTIONS_DEFAULTS,
      ...(alias ? { alias } : null),
    });

    // Clone shares the underlying cache; extensions must be re-specified as cloneWithOptions does not persist them
    const esmOptions: NapiResolveOptions = {
      ...RESOLVE_OPTIONS_DEFAULTS,
      ...(alias ? { alias } : null),
      conditionNames: ['import'],
      mainFields: ['module', 'main'],
    };
    const esmResolver = cjsResolver.cloneWithOptions(esmOptions);

    const aliasKeys = Object.keys(alias ?? {});
    const resolversByAlias = new Map<string, ResolverFactory>();

    /**
     * "oxc-resolver" stores aliases in a hash map, so when several of them match an import ("@/theme" & "@") a random
     * one is used. In Vite the first one always wins, to get the same result other matching aliases are removed.
     */
    function getESMResolver(id: string): ResolverFactory {
      const [winner, ...rest] = aliasKeys.filter(key => matchesAlias(id, key));

      if (rest.length === 0) {
        return esmResolver;
      }

      let resolver = resolversByAlias.get(winner);

      if (!resolver) {
        const isOverlapping = (key: string) =>
          key !== winner && (matchesAlias(key, winner) || matchesAlias(winner, key));

        resolver = cjsResolver.cloneWithOptions({
          ...esmOptions,
          alias: Object.fromEntries(Object.entries(alias!).filter(([key]) => !isOverlapping(key))),
        });
        resolversByAlias.set(winner, resolver);
      }

      return resolver;
    }

    return function resolveModule(id, { filename }) {
      const resolver = isCJSOnlyPackage(id) ? cjsResolver : getESMResolver(id);
      const resolved = resolver.sync(path.dirname(filename), id);

      if (resolved.error) {
        throw resolved.error;
      }

      if (!resolved.path) {
        throw new Error(`oxc-resolver: Failed to resolve module "${id}"`);
      }

      return {
        path: resolved.path,
        builtin: !!resolved.builtin,
      };
    };
  };
}

export type ResolverFactoryOptions = {
  /** Aliases derived from `resolve.alias` of the Vite config, the first matching alias has priority. */
  alias?: NapiResolveOptions['alias'];
};

export type TransformResolverFactory = (options: ResolverFactoryOptions) => TransformResolver;
