import type { TransformResolver } from '@griffel/transform';
import { ResolverFactory, type NapiResolveOptions } from 'oxc-resolver';
import * as fs from 'node:fs';
import * as path from 'node:path';

const RESOLVE_OPTIONS_DEFAULTS: NapiResolveOptions = {
  conditionNames: ['require'],
  // Matches the order used by Turbopack
  extensions: ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.json'],
};

function isCJSOnlyPackage(id: string): boolean {
  return id === 'tslib' || id.startsWith('@babel/runtime') || id.startsWith('@swc/helpers');
}

/** Finds a config that defines "paths", projects without TypeScript use "jsconfig.json". */
function findConfigFile(directory: string): string | undefined {
  for (const name of ['tsconfig.json', 'jsconfig.json']) {
    const configFile = path.join(directory, name);

    if (fs.existsSync(configFile)) {
      return configFile;
    }
  }

  const parentDirectory = path.dirname(directory);

  return parentDirectory === directory ? undefined : findConfigFile(parentDirectory);
}

/**
 * Creates a resolver used to resolve imports inside modules that are evaluated during the transform.
 *
 * ⚠ Turbopack's own resolver (`this.getResolve()`) is asynchronous, while the Griffel transform is synchronous.
 */
export function createResolver(resourcePath: string): { configFile?: string; resolveModule: TransformResolver } {
  const configFile = findConfigFile(path.dirname(resourcePath));
  const options: NapiResolveOptions = {
    ...RESOLVE_OPTIONS_DEFAULTS,
    ...(configFile && { tsconfig: { configFile, references: 'auto' } }),
  };

  const cjsResolver = new ResolverFactory(options);

  // Clone shares the underlying cache; options must be re-specified as cloneWithOptions does not persist them
  const esmResolver = cjsResolver.cloneWithOptions({
    ...options,
    conditionNames: ['import'],
    mainFields: ['module', 'main'],
  });

  return {
    configFile,
    resolveModule(id, { filename }) {
      const resolver = isCJSOnlyPackage(id) ? cjsResolver : esmResolver;
      const resolved = resolver.sync(path.dirname(filename), id);

      if (!resolved.path) {
        throw new Error(`Failed to resolve "${id}" from "${filename}": ${resolved.error}`);
      }

      return { path: resolved.path, builtin: !!resolved.builtin };
    },
  };
}
