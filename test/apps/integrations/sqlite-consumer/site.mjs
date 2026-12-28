// A Web3site that carries SQLite as a port does: its bundle (built by the spec with the shim's plugin), the `sqlite3.wasm` the
// plugin hands it and the `library` declaration the plugin states for that file. The page opens a database in memory through the
// engine and puts the result in its title. Two labels are two addresses declaring the same library by the same hash.
import { fileURLToPath } from 'node:url'

/** The page script's source, which the spec bundles. */
export const SQLITE_CONSUMER_ENTRY = fileURLToPath(new URL('./app-entry.mjs', import.meta.url))

export const SQLITE_MODULE = 'sqlite3.wasm'

/** What the page title reads once a database answered with its sum and the wasm the page fetched hashed to `sha256`. */
export const loadedTitle = (sha256) => `sqlite ok 42 ${sha256}`

/**
 * The files of one site. `script` is the bundled page script, `wasm` the bytes of `sqlite3.wasm` and `declaration` the library
 * declaration for it (its `module` is `SQLITE_MODULE`).
 * @param {{ label: string, script: Uint8Array | string, wasm: Uint8Array, declaration: object }} parts
 * @returns {Record<string, string | Uint8Array>}
 */
export function sqliteConsumerSite ({ label, script, wasm, declaration }) {
  const manifest = {
    orivonApiVersion: 0,
    id: `${label}.orivon.fixture`,
    name: `SQLite site ${label}`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['app.js', SQLITE_MODULE],
    capabilities: { fs: { quotaBytes: 1_048_576 } },
    integrations: [declaration]
  }
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>sqlite pending</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${label}<script type="module" src="app.js"></script></body>`,
    'app.js': script,
    [SQLITE_MODULE]: wasm,
    '.well-known/orivon.json': JSON.stringify(manifest)
  }
}
