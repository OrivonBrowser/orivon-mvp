# ADR-0117: The Node shim is its own repository under MIT, and Orivon pins a version of it

- **Status:** accepted
- **Date:** 2026-11-30
- **Type:** architecture
- **Decided by:** owner

Supersedes `d-0236` (a port finds the shim's esbuild plugin through `ORIVON_MVP_ROOT`).

## Decision

`OrivonBrowser/orivon-shim` is the source of truth of the package `@orivon/shim`, under the MIT licence. It holds Node's
builtins and the `electron` compatibility package rebuilt on `orivon.*`, the esbuild plugin that points a bundle at them,
and the tables of which Node modules and Electron APIs work.

Orivon depends on a pinned version of the package: a git dependency until the package is on npm, and a `devDependency`
because the build bundles it. Orivon needs it for what it runs itself: the shim's page globals that the preload exposes, the
child host that runs a spawned program or a forked child, and the WASI hosts of the local nodes.

`orivon-shim` keeps a copy of `src/contracts/` (the types of `orivon.*`) that `SOURCE.json` records by Orivon commit and by
the hash of each file, refreshed from a public Orivon commit and refused by a guard when a file differs. The author of
`src/contracts/` licenses that copy under MIT; Orivon's own `src/contracts/` keeps Orivon's licence.

## Context

The shim is code that third-party apps bundle into themselves: a ported Node server or Electron app is built together with
it, and its `require('net')` or `import ... from 'electron'` runs the shim's code inside the app's own bundle. Under
Orivon's AGPL-3.0-only licence, code that sits inside an app's bundle binds that app, which is a condition a developer
choosing where to publish an app should not meet through a helper library.

A port found the shim through an Orivon checkout: the plugin lived in `src/shim/bundler/`, a port named the checkout in
`ORIVON_MVP_ROOT` (`d-0236`, provisional: a published package would settle it), and so building a Node app for Orivon
needed the browser's whole repository, its dependencies and its build.

## Alternatives considered

- **Keep the source in Orivon and publish a synced copy.** Rejected: building a Node app for Orivon should never need the
  browser's repository, and the shim's source belongs where the developers who change it take it from. A copy published
  from here would leave a developer's fix, the issues and the tests in a repository they do not use.
- **One licence for both repositories.** Rejected for the reason in Context: the AGPL on the shim binds the apps that
  bundle it, and the MIT licence on the browser would give up the copyleft Orivon keeps for the shell, the broker and the
  loader.

## Reasoning

The shim and the browser change for different people. A developer porting an app touches the shim, its plugin and its
tables, and wants them as a package; a browser developer touches the shell, the broker and the capability API. The shim's
one real coupling to the browser is the contracts, which it copies by hash, so a drift between the two is a failed guard
rather than a surprise. Orivon proves what an app relies on in its own end-to-end suite, which stays where the browser
is, and takes the shim as one pinned input of it.

## Consequences

- A shim change lands in `orivon-shim` with its unit tests, and reaches Orivon through a pull request that bumps the pin
  and carries the app-behaviour catalogue row and the end-to-end spec. A pin change that moves nothing else in
  `package.json` selects the `@core` end-to-end areas.
- Until `orivon-shim`'s CI runs Orivon's end-to-end specs against its own pull requests, those specs prove a shim change
  only when Orivon bumps the pin.
- A contract change the shim uses takes three pull requests in order: Orivon, then the sync in `orivon-shim`, then the pin
  bump.
- Ports install the package and need no Orivon checkout to build; `ORIVON_MVP_ROOT` is not how a port finds the shim.
- The package ships TypeScript, and a build tool applies no `tsconfig` found under `node_modules`. Orivon's Vite config
  restores the shim's compiler options for its files (`electron.vite.config.ts`, `scripts/shim-package.ts`), and the
  package's esbuild plugin does the same for a port.

## Reversibility

- **Cost to reverse:** moderate. Folding the source back into Orivon is a copy of the package's `src/` and a removal of the
  dependency; the MIT grant on a version already published stays with whoever took it.
- **What would make us revisit:** most shim pull requests needing a contract change or a change in Orivon to land, so that
  the three-step order above is the usual path rather than the exception.
