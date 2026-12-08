import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Alias } from 'vite'
import { defineConfig } from 'vitest/config'
import { aliasPattern, aliasTarget, buildAliasEntries, isShimSource, shimEsbuild, shimRoot, shimTypeScript } from './scripts/build/shim-package.js'
import { privacyNotice } from './scripts/build/bundles/privacy-notice-plugin.js'

const root = dirname(fileURLToPath(import.meta.url))
const SHIM_PACKAGE = '@orivon/shim'
const SHIM_SOURCE_DIRS = ['src/shim/', 'src/shim-electron/']

/** A shim module itself, never a test or its support files: those drive real `node:*` servers
 * and disks. electron.vite.config.ts's `isShimImporter` applies the identical rule for the
 * preload build; both share `isShimSource`'s implementation. */
function isShimImporter (importer: string | undefined): boolean {
  return isShimSource(shimRoot, importer, SHIM_SOURCE_DIRS)
}

/**
 * A shim module's own `stream`/`buffer`/`events`/... import resolves to what
 * the renderer build aliases it to (the shim package's module-map.ts), not to Node's
 * builtin; every other importer keeps Node's. Without it a shim test runs
 * against `node:stream`, whose defaults readable-stream 3 does not share, and
 * a bug the page would hit passes here.
 *
 * An alias with a `customResolver`, not a plugin `resolveId`: Vitest settles
 * a bare builtin before plugin hooks run, and only the alias stage sees it.
 */
function shimModuleAliases (): Alias[] {
  return buildAliasEntries().map((entry) => {
    const target = aliasTarget(entry)
    return {
      find: aliasPattern(entry.specifier, entry.prefixOnly),
      replacement: '$&',
      async customResolver (_source, importer, options) {
        if (!isShimImporter(importer)) return null
        return await this.resolve(target, importer, { ...options, skipSelf: true })
      }
    }
  })
}

/** The engine's browser build, as a bundled app gets it: the package's `node` condition would hand the tests a build no app ships. */
function sqliteEngineAlias (): Alias {
  return { find: /^@sqlite\.org\/sqlite-wasm$/, replacement: resolve(root, 'node_modules/@sqlite.org/sqlite-wasm/dist/index.mjs') }
}

// Node, not a DOM: the unit suite tests pure functions and needs no browser.
export default defineConfig({
  plugins: [shimTypeScript(), privacyNotice()],
  esbuild: shimEsbuild,
  resolve: { alias: [...shimModuleAliases(), sqliteEngineAlias()] },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    // A package's `e2e/` folder holds suites that launch Electron: test/vitest.e2e.config.ts runs them.
    exclude: ['node_modules', 'out', 'dist', 'src/packages/*/e2e/**'],
    // The shim package ships TypeScript, which Node loads from no file under node_modules: Vitest compiles it, and
    // gives it the page-module aliases above, as it does any file of this repository.
    server: { deps: { inline: [SHIM_PACKAGE] } }
  }
})
