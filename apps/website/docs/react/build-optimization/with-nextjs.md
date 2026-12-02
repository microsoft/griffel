---
sidebar_position: 4
---

import Tabs from '@theme/Tabs';
import TabItem from '@theme/TabItem';

# With Next.js (Turbopack)

:::info

`@griffel/turbopack-loader` requires Next.js 16 or above.

:::

The loader performs ahead-of-time compilation only. CSS is not extracted as Turbopack has no API to sort CSS rules across chunks, it is inserted by Griffel's runtime.

## Install

<Tabs>
<TabItem value="yarn" label="Yarn">

```shell
yarn add --dev @griffel/turbopack-loader
```

</TabItem>
<TabItem value="npm" label="NPM">

```shell
npm install --save-dev @griffel/turbopack-loader
```

</TabItem>
</Tabs>

## Usage

Add a rule with the loader to your Next.js configuration:

```js
// next.config.mjs
export default {
  turbopack: {
    rules: {
      '*.{js,jsx,ts,tsx}': {
        condition: {
          all: [{ not: 'foreign' }, { content: /make(Reset|Static)?Styles/ }],
        },
        loaders: ['@griffel/turbopack-loader'],
      },
    },
  },
};
```

Server-side rendering is configured in the same way as without the loader, see [SSR usage](/react/guides/ssr-usage).

## Configuration

Please check [the README](https://github.com/microsoft/griffel/tree/main/packages/turbopack-loader) of `@griffel/turbopack-loader` for options and caveats.
