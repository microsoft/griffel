# @griffel/e2e-turbopack

End-to-end test that ensures AOT compilation remains compatible with Turbopack.

The suite packs the local Griffel packages into a temporary project, installs Next.js, runs a real
build of the app in [`src/fixture`](./src/fixture) and asserts that the styles in emitted chunks are
compiled. It also changes a dependency of styles and builds again, as Turbopack persists results of
loaders between builds.

Run it with:

```sh
yarn nx run @griffel/e2e-turbopack:test
```
