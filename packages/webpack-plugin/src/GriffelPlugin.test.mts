import { createFsFromVolume, Volume } from 'memfs';
import * as prettier from 'prettier';
import { describe, it, expect, vi } from 'vitest';
import type {
  Configuration as WebpackConfiguration,
  Compiler as WebpackCompiler,
  StatsError as WebpackStatsError,
  sources,
} from 'webpack';
import { merge } from 'webpack-merge';
import * as fs from 'node:fs';
import * as path from 'node:path';

import { createResolverFactory } from './resolver/createResolverFactory.mjs';

await vi.hoisted(mock);

async function mock() {
  const { Module } = await import('module');
  const path = await import('path');

  const mockedUri = path.resolve(__dirname, './webpackLoader.vitest.cjs');
  const mock = await import('./webpackLoader.mjs');

  const loadOriginal = (Module as any)._load;
  (Module as any)._load = (uri: string, parent: string) => {
    if (uri === mockedUri) return mock.default;
    return loadOriginal(uri, parent);
  };
}

import { GriffelPlugin, type GriffelCSSExtractionPluginOptions } from './GriffelPlugin.mjs';
import type { WebpackLoaderOptions } from './webpackLoader.mjs';

type TestOptions = {
  only?: boolean;

  cssFilename?: string;
  loaderOptions?: WebpackLoaderOptions;
  normalizeHashes?: boolean;
  pluginOptions?: GriffelCSSExtractionPluginOptions;
  webpackConfig?: WebpackConfiguration;
};

const prettierConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../.prettierrc'), { encoding: 'utf-8' }),
);

async function compileSourceWithWebpack(
  entryPath: string,
  options: TestOptions,
): Promise<{
  filesList: string[];
  cssOutput: string;
  moduleSource: string;
}> {
  // CJS interop for Vite
  const { default: MiniCssExtractPlugin } = (await import('mini-css-extract-plugin')) as unknown as {
    default: typeof import('mini-css-extract-plugin');
  };
  const { default: webpack } = (await import('webpack')) as unknown as {
    default: typeof import('webpack');
  };

  const defaultConfig: WebpackConfiguration = {
    context: __dirname,
    entry: {
      bundle: entryPath,
    },

    mode: 'production',
    devtool: false,

    output: {
      path: path.resolve(__dirname),
      filename: '[name].js',
      pathinfo: false,
      assetModuleFilename: '[name][ext]',
    },
    externals: {
      '@griffel/react': 'Griffel',
    },

    module: {
      rules: [
        {
          test: /\.(ts|tsx)$/,
          include: path.dirname(entryPath),
          use: {
            loader: path.resolve(__dirname, './webpackLoader.vitest.cjs'),
            options: options.loaderOptions,
          },
        },
        {
          test: /\.css$/,
          use: [MiniCssExtractPlugin.loader, { loader: 'css-loader' }],
        },
        {
          test: /\.jpg$/,
          type: 'asset/resource',
        },
      ],
    },
    plugins: [
      new GriffelPlugin({
        resolverFactory: createResolverFactory(),
        ...options.pluginOptions,
      }),
      new MiniCssExtractPlugin({
        filename: options.cssFilename ?? '[name].css',
      }),
    ],

    optimization: {
      concatenateModules: false,
      minimizer: [],
    },
    resolve: {
      extensions: ['.js', '.ts'],
    },
  };

  const webpackConfig = merge(defaultConfig, options.webpackConfig || {});
  const compiler = webpack(webpackConfig);

  const virtualFsVolume = createFsFromVolume(new Volume());

  compiler.outputFileSystem = virtualFsVolume as unknown as NonNullable<WebpackCompiler['outputFileSystem']>;
  compiler.outputFileSystem.join = path.join.bind(path);

  return new Promise((resolve, reject) => {
    compiler.run((err, stats) => {
      if (err) {
        reject(err);
        return;
      }

      if (typeof stats === 'undefined') {
        reject(new Error('"stats" from Webpack are not available, unknown error...'));
        return;
      }

      const jsonStats = stats.toJson({ source: true });

      if (stats.hasErrors()) {
        reject(stats.toJson().errors![0]);
        return;
      }

      if (stats.hasWarnings()) {
        reject(stats.toJson().warnings![0]);
        return;
      }

      if (!Array.isArray(jsonStats.modules)) {
        reject(new Error(`"stats.toJson().modules" should be an array, this could be a compilation error...`));
        return;
      }

      const entryModule = jsonStats.modules.find(module => module.nameForCondition === entryPath);

      if (!entryModule) {
        reject(new Error(`Failed to find a fixture in "stats.toJson().modules", this could be a compilation error...`));
        return;
      }

      const filesList = (virtualFsVolume.readdirSync(__dirname) as string[]).sort();
      const cssOutput = filesList
        .filter(filename => filename.includes('.css'))
        .map(filename => {
          return (
            '\n' +
            `/** ${path.basename(filename)} **/` +
            '\n' +
            virtualFsVolume.readFileSync(path.resolve(__dirname, filename), {
              encoding: 'utf-8',
            })
          );
        })
        .join('');

      resolve({
        cssOutput,
        filesList,
        moduleSource: entryModule.source as string,
      });
    });
  });
}

function fixLineEndings(value: string) {
  return String(value).replace(/\r?\n/g, '\n').trim();
}

/**
 * Normalizes Griffel-generated class name hashes in a string.
 * Asset paths are resolved to absolute paths during transform, which causes
 * class name hashes to differ across machines. This replaces all hashes with
 * deterministic ordered placeholders so comparisons are machine-independent.
 *
 * Each string is normalized independently — the first hash encountered becomes
 * `f___0`, the second `f___1`, etc.
 */
function normalizeGriffelHashes(str: string): string {
  const hashRegex = /(?<=[.'"])([fr][a-z0-9]{4,})(?=[{:\s'",[\]])/g;
  const hashes: string[] = [];
  let match;

  // eslint-disable-next-line no-cond-assign
  while ((match = hashRegex.exec(str)) !== null) {
    if (!hashes.includes(match[1])) {
      hashes.push(match[1]);
    }
  }

  let result = str;

  for (let i = 0; i < hashes.length; i++) {
    const hash = hashes[i];
    const prefix = hash[0];
    const placeholder = `${prefix}___${i}`;

    result = result.split(hash).join(placeholder);
  }

  return result;
}

/**
 * Test utility similar to "babel-plugin-tester".
 *
 * See https://webpack.js.org/contribute/writing-a-loader/#testing.
 */
function testFixture(fixtureName: string, options: TestOptions = {}) {
  (options.only ? it.only : it)(
    `"${fixtureName}" fixture`,
    async () => {
      const fixturePath = path.resolve(__dirname, '..', '__fixtures__', fixtureName);

      const tsCodePath = path.resolve(fixturePath, 'code.ts');
      const tsxCodePath = path.resolve(fixturePath, 'code.tsx');

      const tsOutputPath = path.resolve(fixturePath, 'output.ts');
      const tsxOutputPath = path.resolve(fixturePath, 'output.tsx');

      const inputPath = [fs.existsSync(tsCodePath) && tsCodePath, fs.existsSync(tsxCodePath) && tsxCodePath].find(
        Boolean,
      );
      const outputPath = [
        fs.existsSync(tsOutputPath) && tsOutputPath,
        fs.existsSync(tsxOutputPath) && tsxOutputPath,
      ].find(Boolean);

      const errorPath = path.resolve(fixturePath, 'error.ts');
      const expectedError = fs.existsSync(errorPath) && require(errorPath);

      const fsSnapshotPath = path.resolve(fixturePath, 'fs.json');
      const cssOutputPath = path.resolve(fixturePath, 'output.css');

      if (!inputPath) {
        throw new Error(`Failed to find "code.{js,ts,tsx}" in "${fixturePath}"`);
      }

      if (!fs.existsSync(fsSnapshotPath)) {
        throw new Error(`Failed to find "fs.json" in "${fixturePath}"`);
      }

      if (!fs.existsSync(cssOutputPath)) {
        throw new Error(`Failed to find "output.css" in "${fixturePath}"`);
      }

      if (!cssOutputPath && !expectedError) {
        throw new Error(`Failed to find "output.css" or "error.ts" in "${fixturePath}"`);
      }

      if (expectedError) {
        if (!expectedError.default) {
          throw new Error(
            `Please check that "error.ts" contains a default export with an error or regex in "${fixturePath}"`,
          );
        }
      }

      let resultModule = '';
      let resultCSS = '';
      let resultFsSnapshot: string[] = [];

      let resultError: Error | WebpackStatsError = new Error();

      try {
        const result = await compileSourceWithWebpack(inputPath, options);

        resultModule = fixLineEndings(
          await prettier.format(result.moduleSource, {
            ...prettierConfig,
            parser: 'typescript',
          }),
        );
        resultCSS = fixLineEndings(
          await prettier.format(result.cssOutput, {
            ...prettierConfig,
            parser: 'css',
          }),
        );
        resultFsSnapshot = result.filesList;
      } catch (err) {
        if (expectedError) {
          resultError = err as WebpackStatsError;
        } else {
          throw err;
        }
      }

      const fsSnapshot = JSON.parse(await fs.promises.readFile(fsSnapshotPath, { encoding: 'utf8' }));

      if (outputPath) {
        const moduleOutput = fixLineEndings(await fs.promises.readFile(outputPath, { encoding: 'utf8' }));

        if (options.normalizeHashes) {
          expect(normalizeGriffelHashes(resultModule)).toBe(moduleOutput);
        } else {
          expect(resultModule).toBe(moduleOutput);
        }
      }

      if (cssOutputPath) {
        const cssOutput = fixLineEndings(await fs.promises.readFile(cssOutputPath, { encoding: 'utf8' }));

        if (options.normalizeHashes) {
          expect(normalizeGriffelHashes(resultCSS)).toBe(cssOutput);
        } else {
          expect(resultCSS).toBe(cssOutput);
        }
      }

      if (expectedError) {
        expect(resultError.message).toMatch(expectedError.default);
      }

      expect(resultFsSnapshot).toMatchObject(fsSnapshot);
    },
    15000,
  );
}

describe('GriffelCSSExtractionPlugin', () => {
  // Basic assertions
  // --------------------
  testFixture('basic-rules');
  testFixture('reset');
  testFixture('reset-media');
  testFixture('mixed');
  testFixture('mixed-vm');
  testFixture('empty');

  // Ensures that a file without makeStyles() calls remains unprocessed
  testFixture('missing-calls');

  // Multiple calls of __styles
  testFixture('multiple');

  // Deduplicate rules in stylesheet
  testFixture('rules-deduplication');

  // Sorting rules by buckets
  testFixture('style-buckets');
  testFixture('style-buckets-scope');

  // Assets
  // --------------------
  testFixture('assets', { normalizeHashes: true });
  testFixture('assets-flip', { normalizeHashes: true });
  testFixture('assets-multiple', { normalizeHashes: true });
  testFixture('reset-assets', { normalizeHashes: true });

  // Config
  // --------------------

  // Custom filenames in mini-css-extract-plugin
  testFixture('config-name', { cssFilename: '[name].[contenthash].css' });

  // Custom classNameHashSalt
  testFixture('config-classname-hash-salt', {
    loaderOptions: {
      classNameHashSalt: 'prefix',
    },
  });

  // Config that disables SplitChunksPlugin
  testFixture('config-no-split-chunks', {
    webpackConfig: {
      optimization: {
        splitChunks: false,
      },
    },
  });

  // Config that forces chunk splitting
  testFixture('config-split-chunks', {
    webpackConfig: {
      optimization: {
        splitChunks: {
          cacheGroups: {
            styles: {
              enforce: true,
              name: 'split',
              test: /chunk[A|B]/,
              chunks: 'all',
            },
          },
        },
      },
    },
  });

  // Compatibility
  // --------------------

  // "pathinfo" adds comments with paths to output
  testFixture('basic-rules', { webpackConfig: { output: { pathinfo: true } } });

  // With existing CSS
  testFixture('with-css');

  // Chunks
  // --------------------
  testFixture('with-chunks');

  // Unstable
  // --------------------
  testFixture('unstable-attach-to-main', {
    pluginOptions: { unstable_attachToEntryPoint: 'main' },
    webpackConfig: {
      entry: {
        bundleB: path.resolve(__dirname, '..', '__fixtures__', 'unstable-attach-to-main', 'codeB.ts'),
      },
    },
  });

  // Performance
  // --------------------
  it('reads only the source of the Griffel CSS asset', async () => {
    const entryPath = path.resolve(__dirname, '..', '__fixtures__', 'with-chunks', 'code.ts');
    const readAssetNames = new Set<string>();

    // Records which asset sources are read at the stage used by GriffelPlugin. In Rspack, every read of an asset
    // copies its source from native code, so reading all assets to find one is expensive in large builds.
    const trackAssetReadsPlugin = {
      apply(compiler: WebpackCompiler) {
        const { Compilation } = compiler.webpack;

        compiler.hooks.compilation.tap('TrackAssetReadsPlugin', compilation => {
          const assetSources = new Map<string, sources.Source>();

          compilation.hooks.processAssets.tap(
            { name: 'TrackAssetReadsPlugin', stage: Compilation.PROCESS_ASSETS_STAGE_PRE_PROCESS - 1 },
            assets => {
              for (const assetName of Object.keys(assets)) {
                assetSources.set(assetName, assets[assetName]);
                Object.defineProperty(assets, assetName, {
                  configurable: true,
                  enumerable: true,
                  get: () => {
                    readAssetNames.add(assetName);
                    return assetSources.get(assetName);
                  },
                  set: (source: sources.Source) => {
                    assetSources.set(assetName, source);
                  },
                });
              }
            },
          );
          compilation.hooks.processAssets.tap(
            { name: 'TrackAssetReadsPlugin', stage: Compilation.PROCESS_ASSETS_STAGE_PRE_PROCESS + 1 },
            assets => {
              for (const [assetName, source] of assetSources) {
                Object.defineProperty(assets, assetName, {
                  configurable: true,
                  enumerable: true,
                  writable: true,
                  value: source,
                });
              }
            },
          );
        });
      },
    };

    await compileSourceWithWebpack(entryPath, {
      webpackConfig: { plugins: [trackAssetReadsPlugin] },
    });

    expect([...readAssetNames]).toEqual(['griffel.css']);
  });

  // Error reporting
  // --------------------
  it('warns when style bucket annotations are stripped from extracted CSS', async () => {
    const entryPath = path.resolve(__dirname, '..', '__fixtures__', 'style-buckets', 'code.ts');

    // Emulates tools that remove comments from emitted CSS assets, for example
    // "builtin:lightningcss-loader" that is enabled by default in Rsbuild
    class StripCSSCommentsPlugin {
      apply(compiler: WebpackCompiler) {
        compiler.hooks.compilation.tap('StripCSSCommentsPlugin', compilation => {
          compilation.hooks.processAssets.tap(
            {
              name: 'StripCSSCommentsPlugin',
              // Runs before the stage used by GriffelPlugin to sort CSS rules
              stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
            },
            assets => {
              for (const assetName of Object.keys(assets)) {
                if (!assetName.endsWith('.css')) {
                  continue;
                }

                const source = assets[assetName]
                  .source()
                  .toString()
                  .replace(/\/\*[\s\S]*?\*\//g, '');

                compilation.updateAsset(assetName, new compiler.webpack.sources.RawSource(source));
              }
            },
          );
        });
      }
    }

    let warning: WebpackStatsError | undefined;

    try {
      // The harness rejects on warnings, so a rejection is the assertion target
      await compileSourceWithWebpack(entryPath, {
        webpackConfig: { plugins: [new StripCSSCommentsPlugin()] },
      });
    } catch (e) {
      warning = e as WebpackStatsError;
    }

    expect(warning).toBeDefined();
    expect(warning!.message).toContain('has no style bucket annotations');
  });

  it('includes the offending filename in VM evaluation errors', async () => {
    const fixturePath = path.resolve(__dirname, '..', '__fixtures__', 'vm-error-trace');
    const entryPath = path.resolve(fixturePath, 'code.ts');

    // Replace machine-specific paths and line numbers so snapshots are stable across environments
    const repoRoot = path.resolve(__dirname, '../../..');
    const normalize = (s: string) =>
      s
        .split(repoRoot)
        .join('<repo>')
        .replace(/:\d+(:\d+)?/g, ':<line>');

    let error: WebpackStatsError | undefined;

    try {
      await compileSourceWithWebpack(entryPath, {});
    } catch (e) {
      error = e as WebpackStatsError;
    }

    expect(error).toBeDefined();
    expect(normalize(error!.message)).toMatchInlineSnapshot(`
        "Module build failed (from ./webpackLoader.vitest.cjs):
        <repo>/packages/transform/src/evaluation/module.mts:<line>
        			throw hostError;
        			^

        <repo>/packages/webpack-plugin/__fixtures__/vm-error-trace/broken.ts:<line>
        const color = obj.missingProp;
                          ^

        TypeError: Cannot read properties of undefined (reading 'missingProp')
            at <repo>/packages/webpack-plugin/__fixtures__/vm-error-trace/broken.ts:<line>
            at <repo>/packages/webpack-plugin/__fixtures__/vm-error-trace/broken.ts:<line>
            at Script.runInContext (node:vm:<line>)
            at Module.evaluate (<repo>/packages/transform/src/evaluation/module.mts:<line>)
            at require.Object.assign.ensure (<repo>/packages/transform/src/evaluation/module.mts:<line>)
            at <repo>/packages/webpack-plugin/__fixtures__/vm-error-trace/code.ts:<line>
            at <repo>/packages/webpack-plugin/__fixtures__/vm-error-trace/code.ts:<line>
            at Script.runInContext (node:vm:<line>)
            at Module.evaluate (<repo>/packages/transform/src/evaluation/module.mts:<line>)
            at vmEvaluator (<repo>/packages/transform/src/evaluation/vmEvaluator.mts:<line>)"
      `);
  }, 15000);
});
