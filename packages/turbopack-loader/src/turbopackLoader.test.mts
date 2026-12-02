import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { turbopackLoader, type TurbopackLoaderOptions } from './turbopackLoader.mjs';

describe('turbopackLoader', () => {
  let projectDir: string;

  beforeEach(() => {
    projectDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'griffel-turbopack-')));
  });

  afterEach(() => {
    fs.rmSync(projectDir, { recursive: true, force: true });
  });

  function writeFile(name: string, contents: string): string {
    const filename = path.join(projectDir, name);

    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);

    return filename;
  }

  function runLoader(sourceCode: string, options: TurbopackLoaderOptions = {}, inputSourceMap?: unknown) {
    const dependencies: string[] = [];
    let output: { error: Error | null; code?: string; sourceMap?: unknown } | undefined;

    turbopackLoader.call(
      {
        resourcePath: writeFile('src/Component.styles.ts', sourceCode),
        addContextDependency: () => undefined,
        addDependency: file => dependencies.push(path.relative(projectDir, file).split(path.sep).join('/')),
        callback: (error, code, sourceMap) => {
          output = { error, code, sourceMap };
        },
        getOptions: () => options,
      },
      sourceCode,
      inputSourceMap,
    );

    return { ...output!, dependencies };
  }

  it('keeps CSS in the code to insert it in runtime', () => {
    const { code } = runLoader(`import { makeResetStyles, makeStyles } from '@griffel/react';
export const useStyles = makeStyles({ root: { color: 'red' } });
export const useResetStyles = makeResetStyles({ color: 'red' });`);

    expect(code).toMatchInlineSnapshot(`
      "import { __resetStyles, __styles } from '@griffel/react';
      export const useStyles = __styles({"root":{"sj55zd":"fe3e8s9"}}, {"d":[".fe3e8s9{color:red;}"]});
      export const useResetStyles = __resetStyles("rtokvmb", null, [".rtokvmb{color:red;}"]);"
    `);
  });

  it('passes files without Griffel calls through', () => {
    const sourceCode = `export const color = 'red';`;
    const sourceMap = { version: 3 };

    expect(runLoader(sourceCode, {}, sourceMap)).toMatchObject({ code: sourceCode, sourceMap });
  });

  it('passes files that only mention Griffel through', () => {
    const sourceCode = `// makeStyles\nexport const color = 'red';`;
    const sourceMap = { version: 3 };

    expect(runLoader(sourceCode, {}, sourceMap)).toMatchObject({ code: sourceCode, sourceMap });
  });

  it('passes files that are not ES modules through', () => {
    const sourceCode = `const { makeStyles } = require('@griffel/react'); module.exports = makeStyles({});`;

    expect(runLoader(sourceCode)).toMatchObject({ error: null, code: sourceCode });
  });

  it('does not transform makeStaticStyles() by default', () => {
    const sourceCode = `import { makeStaticStyles } from '@griffel/react';
export const useStaticStyles = makeStaticStyles({ body: { color: 'red' } });`;

    expect(runLoader(sourceCode).code).toBe(sourceCode);
    expect(runLoader(sourceCode, { functionsToTransform: ['makeStaticStyles'] }).code).toContain('__staticStyles(');
  });

  describe('paths', () => {
    const sourceCode = `import { makeStyles } from '@griffel/react';
import { color } from '@/colors';
export const useStyles = makeStyles({ root: { color } });`;
    const compilerOptions = { paths: { '@/*': ['./src/*'] } };

    it.each([
      ['tsconfig.json', { compilerOptions }],
      ['tsconfig.json', { compilerOptions, include: ['app'] }],
      ['jsconfig.json', { compilerOptions }],
    ])('handles imports defined in "%s" (%j)', (configFile, config) => {
      writeFile(configFile, JSON.stringify(config));
      writeFile('src/colors.js', `export const color = 'cyan';`);
      writeFile('src/colors.ts', `export const color: string = 'magenta';`);

      const { code, dependencies } = runLoader(sourceCode);

      expect(code).toContain('{color:magenta;}');
      expect(dependencies).toEqual([configFile, 'src/colors.ts']);
    });
  });

  describe('dependencies', () => {
    const sourceCode = `import { makeStyles } from '@griffel/react';
import { color } from './theme';
export const useStyles = makeStyles({ root: { color } });`;

    beforeEach(() => {
      writeFile('src/theme.ts', `import { brand } from './palette';\nexport const color = brand;`);
      writeFile('src/palette.ts', `export const brand = 'magenta';`);
    });

    it('reports transitive dependencies on every run', () => {
      const expected = ['src/theme.ts', 'src/palette.ts'];

      expect(runLoader(sourceCode).dependencies).toEqual(expected);
      expect(runLoader(sourceCode).dependencies).toEqual(expected);
    });

    it('picks up changes in transitive dependencies', () => {
      expect(runLoader(sourceCode).code).toContain('{color:magenta;}');

      writeFile('src/palette.ts', `export const brand = 'cyan';`);

      expect(runLoader(sourceCode).code).toContain('{color:cyan;}');
    });
  });

  describe('assets', () => {
    beforeEach(() => {
      writeFile('src/image.png', '');
    });

    it.each(['image', 'image.src', 'image.src.toString()'])('passes files that use "%s" through', expression => {
      const sourceCode = `import { makeStyles } from '@griffel/react';
import image from './image.png';
export const useStyles = makeStyles({ root: { backgroundImage: \`url(\${${expression}})\` } });`;

      expect(runLoader(sourceCode)).toMatchObject({ error: null, code: sourceCode });
    });

    it('transforms files that do not use assets in styles', () => {
      const { code } = runLoader(`import { makeStyles } from '@griffel/react';
import image from './image.png';
const color = ['red'][0];
export const useStyles = makeStyles({ root: { color } });
export const url = image.src;`);

      expect(code).toContain('__styles(');
    });
  });

  it('throws on missing files & tracks a directory where they could be created', () => {
    const contextDependencies: string[] = [];
    const sourceCode = `import { makeStyles } from '@griffel/react';
import { color } from './theme/missing';
export const useStyles = makeStyles({ root: { color } });`;

    expect(() =>
      turbopackLoader.call(
        {
          resourcePath: writeFile('src/Component.styles.ts', sourceCode),
          addContextDependency: directory => contextDependencies.push(directory),
          addDependency: () => undefined,
          callback: () => undefined,
          getOptions: () => ({}),
        },
        sourceCode,
      ),
    ).toThrow('Failed to resolve "./theme/missing"');

    expect(contextDependencies).toEqual([path.join(projectDir, 'src', 'theme')]);
  });
});
