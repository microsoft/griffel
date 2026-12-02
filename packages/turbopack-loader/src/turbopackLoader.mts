import { EvalCache, Module, transformSync, type TransformOptions, type TransformResolver } from '@griffel/transform';
import * as path from 'node:path';

import { createResolver } from './createResolver.mjs';

/** Turbopack accepts only options that can be serialized to JSON. */
export type TurbopackLoaderOptions = Pick<
  TransformOptions,
  'classNameHashSalt' | 'functionsToTransform' | 'importsToTransform'
>;

/** A subset of Webpack's loader context that is implemented by Turbopack. */
export type TurbopackLoaderContext = {
  resourcePath: string;

  addContextDependency(directory: string): void;
  addDependency(file: string): void;
  callback(error: Error | null, sourceCode?: string, sourceMap?: unknown): void;
  getOptions(): TurbopackLoaderOptions;
};

// "makeStaticStyles" is not included as "@fluentui/react-components" does not export "__staticStyles"
const DEFAULT_FUNCTIONS_TO_TRANSFORM: NonNullable<TurbopackLoaderOptions['functionsToTransform']> = [
  'makeStyles',
  'makeResetStyles',
];

/** Mirrors the check in `Module`, all other files are evaluated to a placeholder. */
function isAsset(filename: string): boolean {
  return !Module.extensions.has(path.extname(filename).toLowerCase());
}

function isNonESMError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('is not an ES module');
}

/** Returns `null` when a file should not be modified. */
function compile(context: TurbopackLoaderContext, sourceCode: string): string | null {
  const {
    classNameHashSalt,
    functionsToTransform = DEFAULT_FUNCTIONS_TO_TRANSFORM,
    importsToTransform,
  } = context.getOptions();

  // Early return to handle cases when there is no Griffel usage in the file
  if (!functionsToTransform.some(functionName => sourceCode.includes(functionName))) {
    return null;
  }

  // WHAT?
  //   Drops all evaluated modules, not only the current one. A resolver is created for every file for the same reason.
  // WHY?
  //   Turbopack runs loaders in long living processes & persists their results between builds. Modules that come from
  //   a cache could be stale and do not resolve own imports, so these would not be reported as dependencies.
  Module.invalidate();
  EvalCache.clear();

  const { configFile, resolveModule } = createResolver(context.resourcePath);
  let usesAssets = false;

  if (configFile) {
    context.addDependency(configFile);
  }

  const resolveAndTrack: TransformResolver = (id, params) => {
    try {
      const resolved = resolveModule(id, params);

      usesAssets ||= isAsset(resolved.path);
      context.addDependency(resolved.path.split('?')[0]);

      return resolved;
    } catch (error) {
      // Allows to recover once a missing file is created
      if (id.startsWith('.')) {
        context.addContextDependency(path.dirname(path.resolve(path.dirname(params.filename), id)));
      }

      throw error;
    }
  };

  try {
    const result = transformSync(sourceCode, {
      classNameHashSalt,
      extractCSS: false,
      filename: context.resourcePath,
      functionsToTransform,
      importsToTransform,
      resolveModule: resolveAndTrack,
    });

    // URLs of assets are known only to Turbopack, styles that use them have to be processed in runtime
    return result.usedProcessing && !usesAssets ? result.code : null;
  } catch (error) {
    // Placeholders of assets do not match objects provided by Next.js, so an error could be caused by them
    if (usesAssets || isNonESMError(error)) {
      return null;
    }

    throw error;
  }
}

export function turbopackLoader(this: TurbopackLoaderContext, sourceCode: string, inputSourceMap?: unknown): void {
  const compiledCode = compile(this, sourceCode);

  if (compiledCode === null) {
    this.callback(null, sourceCode, inputSourceMap);
    return;
  }

  this.callback(null, compiledCode);
}
