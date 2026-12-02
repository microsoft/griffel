import {
  configureYarn,
  copyAssets,
  createTempDir,
  installPackages,
  packLocalPackage,
  removeTempDir,
  sh,
} from '@griffel/e2e-utils';
import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(import.meta.dirname, '..', '..', '..');

const NEXT_BUILD_TIMEOUT = 90_000;

const GRIFFEL_PACKAGES = [
  '@griffel/style-types',
  '@griffel/core',
  '@griffel/react',
  '@griffel/transform-shaker',
  '@griffel/transform',
  '@griffel/turbopack-loader',
];

describe('@griffel/turbopack-loader', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = createTempDir('turbopack');

    await copyAssets({ assetsPath: path.resolve(import.meta.dirname, 'fixture'), tempDir });
    await configureYarn({ tempDir, rootDir: ROOT_DIR });

    const resolutions = await Promise.all(GRIFFEL_PACKAGES.map(pkg => packLocalPackage(ROOT_DIR, tempDir, pkg)));

    await installPackages({
      packages: [['next', '^16.0.0'], 'react', 'react-dom'],
      resolutions,
      tempDir,
      rootDir: ROOT_DIR,
    });
  });

  afterAll(() => removeTempDir(tempDir));

  async function buildClientCode(): Promise<string> {
    await sh('yarn next build', tempDir, { timeout: NEXT_BUILD_TIMEOUT });

    const staticDir = path.resolve(tempDir, '.next', 'static');
    const files = await fs.promises.readdir(staticDir, { recursive: true });
    const contents = await Promise.all(
      files
        .filter(file => file.endsWith('.js'))
        .map(file => fs.promises.readFile(path.resolve(staticDir, file), 'utf8')),
    );

    return contents.join('\n');
  }

  it('compiles styles, keeps files with assets in runtime & rebuilds when a dependency changes', async () => {
    const code = await buildClientCode();

    expect(code).toMatch(/\.r\w+\{display:flex;color:green;\}/);
    expect(code).toMatch(/\.f\w+\{background-color:blue;\}/);
    expect(code).toMatch(/\.f\w+:focus\{outline-offset:5px;\}/);
    expect(code).not.toMatch(/outlineOffset:\s*['"]5px['"]/);

    expect(code).toContain('backgroundImage: `url(${');

    // Turbopack persists results of loaders in ".next" between builds
    await fs.promises.writeFile(
      path.resolve(tempDir, 'src', 'colors.js'),
      `export const colors = { background: 'cyan', foreground: 'red' };`,
    );

    const rebuiltCode = await buildClientCode();

    expect(rebuiltCode).toContain('{background-color:cyan;}');
    expect(rebuiltCode).not.toContain('{background-color:blue;}');
  });
});
