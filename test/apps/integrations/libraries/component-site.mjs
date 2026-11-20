// The files of a site whose integration is a component that links a library: a standard that defines LIBHASH_0_1@library-component.eth,
// a library (`lib.hash@0.1.0`, a component that exports `orivon:lib/hash` and imports nothing) and a crypto integration, a component
// whose world imports that interface, that answers the code by handing the bytes it is asked about to the library. Each module has
// jco's output beside it. Read from files/component/ (see BUILD.md for how the binaries are made), with the hashes the declarations
// state worked out from the bytes, so they cannot drift from the files.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/component/', import.meta.url))

export const LIBRARY_COMPONENT_SITE = 'library-component.eth'
export const LIBRARY_COMPONENT_CODE = 'LIBHASH_0_1@library-component.eth'
export const LIBRARY_COMPONENT_LIBRARY = 'lib.hash@0.1.0'
export const LIBRARY_COMPONENT_LIBRARY_MODULE = 'libs/lib-hash.wasm'
export const LIBRARY_COMPONENT_MODULE = 'logic/consumer.wasm'
export const LIBRARY_COMPONENT_STANDARD = 'standards/libhash-0-1.json'
/** jco's glue of the library and of the component that links it. */
export const LIBRARY_GLUE_PATH = 'libs/lib-hash.p2/lib-hash.js'
export const CONSUMER_GLUE_PATH = 'logic/consumer.p2/consumer.js'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function libraryComponentFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/**
 * The declarations of the site. With `library: false` the library is not declared, so the component's import has nothing to link.
 * @param {{ library?: boolean }} [options]
 * @returns {object[]}
 */
export function libraryComponentIntegrations ({ library = true } = {}) {
  const files = libraryComponentFiles()
  return [
    { type: 'standard', id: 'libhash-standard', name: 'Library hash standard', code: LIBRARY_COMPONENT_CODE, module: LIBRARY_COMPONENT_STANDARD, hash: sha256(files[LIBRARY_COMPONENT_STANDARD]) },
    ...(!library ? [] : [{ type: 'library', id: 'hash', name: 'SHA-256', library: LIBRARY_COMPONENT_LIBRARY, module: LIBRARY_COMPONENT_LIBRARY_MODULE, hash: sha256(files[LIBRARY_COMPONENT_LIBRARY_MODULE]) }]),
    { type: 'crypto', id: 'digest', name: 'Digest', codes: [LIBRARY_COMPONENT_CODE], hosting: 'component', module: LIBRARY_COMPONENT_MODULE, hash: sha256(files[LIBRARY_COMPONENT_MODULE]) }
  ]
}

/**
 * The site as a bundle: every file under files/component/, an entry page and the manifest that declares the integrations.
 * `files` replaces or adds files (a test hand-edits one), and `integrations` replaces the declarations.
 * @param {{ appId?: string, library?: boolean, files?: Record<string, string | Uint8Array>, integrations?: object[] }} [options] `appId` is the package name the manifest declares; a second copy added to one browser needs another
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function libraryComponentSiteFiles ({ appId = 'library.component.example', library = true, files = {}, integrations = libraryComponentIntegrations({ library }) } = {}) {
  const held = { ...libraryComponentFiles(), ...files }
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Library hash</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>A site whose integration links a library.</body>')
  return {
    ...held,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Library component site',
      version: '1.0.0',
      entry: 'index.html',
      assets: Object.keys(held),
      capabilities: {},
      standards: [LIBRARY_COMPONENT_CODE],
      integrations
    })
  }
}
