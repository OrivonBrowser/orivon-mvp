// A Web3site that declares the shared `add` library and loads it as a page does: fetches its module, hashes the bytes it was
// given, instantiates them and reports the result in the page title. Two sites built here differ only in a label, so they have
// different addresses and declare the same library by the same hash. Read from files/ (see BUILD.md), with the hash the
// declaration states worked out from the bytes.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const LIBRARY_ID = 'lib.add@1.0.0'
export const LIBRARY_MODULE = 'lib/add.wasm'

/** The bytes of the library, as the sites ship them. */
export const libraryWasm = () => new Uint8Array(readFileSync(fileURLToPath(new URL('./files/add.wasm', import.meta.url))))

export const librarySha256 = () => createHash('sha256').update(libraryWasm()).digest('hex')

/** What the page title reads once the module was fetched, hashed and called as `add(2, 40)`. */
export const loadedTitle = () => `library ok 42 ${librarySha256()}`

const SCRIPT = `fetch('lib/add.wasm').then(async (response) => {
  const bytes = await response.arrayBuffer()
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  const { instance } = await WebAssembly.instantiate(bytes)
  document.title = 'library ok ' + instance.exports.add(2, 40) + ' ' + digest
}).catch((error) => { document.title = 'library failed ' + error })
`

/**
 * The files of one site. `label` makes the site its own: it is in the page and in the name, so two labels are two addresses.
 * @param {string} label
 * @returns {Record<string, string | Uint8Array>}
 */
export function librarySite (label) {
  const manifest = {
    orivonApiVersion: 0,
    id: `${label}.orivon.fixture`,
    name: `Library site ${label}`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['app.js', LIBRARY_MODULE],
    capabilities: { fs: { quotaBytes: 1_048_576 } },
    integrations: [{ type: 'library', id: 'add', name: 'Add', library: LIBRARY_ID, module: LIBRARY_MODULE, hash: librarySha256() }]
  }
  return {
    'index.html': `<!doctype html><meta charset="utf-8"><title>library pending</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${label}<script src="app.js"></script></body>`,
    'app.js': SCRIPT,
    [LIBRARY_MODULE]: libraryWasm(),
    '.well-known/orivon.json': JSON.stringify(manifest)
  }
}

/** The labels of the two sites the specs share the library between. */
export const LIBRARY_SITE_A = 'library-a'
export const LIBRARY_SITE_B = 'library-b'

export const librarySiteAFiles = () => librarySite(LIBRARY_SITE_A)
export const librarySiteBFiles = () => librarySite(LIBRARY_SITE_B)
