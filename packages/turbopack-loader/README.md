# Turbopack loader for Griffel

A loader for [Turbopack](https://nextjs.org/docs/app/api-reference/turbopack) that performs ahead-of-time compilation for [`@griffel/react`](../react).

<!-- START doctoc generated TOC please keep comment here to allow auto update -->
<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->

- [Install](#install)
- [Usage](#usage)
- [Options](#options)
- [How it works](#how-it-works)
- [Caveats](#caveats)

<!-- END doctoc generated TOC please keep comment here to allow auto update -->

## Install

```bash
yarn add --dev @griffel/turbopack-loader
# or
npm install --save-dev @griffel/turbopack-loader
```

> ⚠️ The loader requires Next.js 16 or above.

## Usage

Within your Next.js configuration, add a rule with the loader:

```js
// next.config.mjs
export default {
  turbopack: {
    rules: {
      '*.{js,jsx,ts,tsx}': {
        condition: {
          all: [
            // Skips "node_modules", remove it if your dependencies contain makeStyles() calls that are not compiled.
            // This is not required for Fluent UI.
            { not: 'foreign' },
            // Avoids running the loader for files that do not use Griffel
            { content: /make(Reset|Static)?Styles/ },
          ],
        },
        loaders: ['@griffel/turbopack-loader'],
      },
    },
  },
};
```

## Options

```js
{
  loader: '@griffel/turbopack-loader',
  options: {
    // A salt that is added to generated class names
    classNameHashSalt: '',

    // Modules that export Griffel functions, they also should export "__styles" & "__resetStyles"
    // (default: ["@griffel/core", "@griffel/react", "@fluentui/react-components"])
    importsToTransform: ['@griffel/react'],

    // Functions that should be treated as Griffel style calls (default: ["makeStyles", "makeResetStyles"])
    functionsToTransform: ['makeStyles', 'makeResetStyles', 'makeStaticStyles'],
  },
}
```

`makeStaticStyles()` is not compiled by default as `@fluentui/react-components` does not export the function it is compiled to.

## How it works

Calls of `makeStyles()` & `makeResetStyles()` are evaluated at build time and replaced with their results. CSS rules stay in JavaScript and are inserted to the DOM by Griffel's runtime.

Unlike `@griffel/webpack-plugin` and `@griffel/vite-plugin`, the loader does not perform CSS extraction. Griffel relies on the order of CSS rules, so extracted rules have to be sorted across all chunks and Turbopack has no API to do that.

## Caveats

- Files that import assets to use them in styles (for example, `` `url(${image.src})` ``) are handled by the runtime, as URLs of assets are known only to Turbopack.
- Files that are not ES modules are handled by the runtime.
- Styles are evaluated in Node.js, values that are provided by Next.js at build time are not available. Calls of `next/font`, `import.meta` & browser globals cause a build error. Variables from `env` in `next.config.js` are evaluated to `undefined`, so styles that use them **are dropped**. Add the `/* griffel-css-extraction-disable */` comment on top of these files to handle them by the runtime.
- Imports in evaluated modules are resolved with `paths` from the closest `tsconfig.json` or `jsconfig.json`. `turbopack.resolveAlias` & `turbopack.resolveExtensions` are not supported.
- Source maps of compiled files do not account for the compiled calls. Add `'production'` to `condition` to keep the original code in development.
