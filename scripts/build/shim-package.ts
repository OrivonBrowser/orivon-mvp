// Where the build and the unit tests find the Node shim, which is the package `@orivon/shim`.
//
// The two configs that use this file are run by Node, and Node strips types from no file under node_modules
// (the package ships TypeScript), so a bare `@orivon/shim/...` import of one of its modules in a config fails to load (the package's root is JavaScript and loads by name). A relative import
// is compiled with the config instead, so the two modules a config needs are imported by their path in the
// installed package. Everything else reaches the package by name, as the rest of the repository does.
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { shimTsconfigRaw } from '@orivon/shim'
import { transformWithEsbuild, type Plugin, type Rollup } from 'vite'
import type { ShimAliasEntry } from '../../node_modules/@orivon/shim/src/shim/module-map.js'

export { aliasPattern, buildAliasEntries } from '../../node_modules/@orivon/shim/src/shim/module-map.js'
export { isShimSource } from '../../node_modules/@orivon/shim/src/shim/is-shim-source.js'

/** The installed package's folder, which holds `src/shim/` and `src/shim-electron/`. */
export const shimRoot = dirname(createRequire(import.meta.url).resolve('@orivon/shim/package.json'))

/**
 * What an alias row stands for: a `local` row is a file of the package's `src/shim/`, and a `package` row is the bare name
 * of an npm package the shim depends on. The name stays bare because a builtin's name is a builtin to a Node build, which
 * the preload build relies on for `events`: the sandboxed preload's own `require` answers it, and only a page build
 * resolves the name to the package. The renderer finds the package from this repository's top level, where npm hoists
 * the shim's dependencies; scripts/build/tests/bundled-dependencies.test.ts fails if it did not.
 */
export function aliasTarget ({ kind, implementation }: Pick<ShimAliasEntry, 'kind' | 'implementation'>): string {
  return kind === 'local' ? resolve(shimRoot, 'src/shim', implementation) : implementation
}

/** A TypeScript file of the installed package, which is under node_modules. */
const SHIM_TYPESCRIPT = /[\\/]node_modules[\\/]@orivon[\\/]shim[\\/].*\.ts$/

/**
 * Compiles the package's TypeScript before Vite's own pass (`shimEsbuild` takes these files out of it). Vite reads no
 * tsconfig for a file under node_modules, and without one compiles a class field as an assignment in the constructor,
 * where the shim's own tsconfig (and so its own tests) have it defined: a declared field with no value then exists on
 * every instance, and a subclass field starts over after the base constructor ran. The package exports the options its
 * own tsconfig gives its files (`shimTsconfigRaw`) for this case; this repository's files and vendor/ keep their own.
 */
export function shimTypeScript (): Plugin {
  return {
    name: 'orivon:shim-typescript',
    enforce: 'pre',
    async transform (code, id) {
      const file = id.split('?')[0] ?? id
      if (!SHIM_TYPESCRIPT.test(file)) return null
      const out = await transformWithEsbuild(code, file, { loader: 'ts', target: 'esnext', sourcemap: true, tsconfigRaw: shimTsconfigRaw })
      return { code: out.code, map: out.map as unknown as Rollup.SourceMapInput }
    }
  }
}

/** Vite's `esbuild` option with the package's TypeScript left to `shimTypeScript`: a second pass would drop the fields again. Its default excludes `.js` files. */
export const shimEsbuild = { exclude: [/\.js$/, SHIM_TYPESCRIPT] }
