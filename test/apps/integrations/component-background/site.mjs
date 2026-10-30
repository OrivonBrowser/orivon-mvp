// The files of the background component's site: a standard that defines TICK_0_1@component-background.eth and a crypto integration that
// provides it from a WebAssembly component that also exports a background run, which returns at once with a failure each time it is
// started. The declaration asks for Background execution. Read from files/ (see BUILD.md for how the binaries are made), with the hashes
// the declarations state worked out from the bytes, so they cannot drift from the files.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const COMPONENT_BACKGROUND_SITE = 'component-background.eth'
export const COMPONENT_BACKGROUND_CODE = 'TICK_0_1@component-background.eth'
export const COMPONENT_BACKGROUND_MODULE = 'logic/component-background.wasm'
export const COMPONENT_BACKGROUND_STANDARD = 'standards/tick-0-1.json'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function componentBackgroundFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/** The declarations of the site: the standard, and a crypto integration that provides it from the component and asks for Background execution. @returns {object[]} */
export function componentBackgroundIntegrations () {
  const files = componentBackgroundFiles()
  return [
    { type: 'standard', id: 'tick-standard', name: 'Tick standard', code: COMPONENT_BACKGROUND_CODE, module: COMPONENT_BACKGROUND_STANDARD, hash: sha256(files[COMPONENT_BACKGROUND_STANDARD]) },
    { type: 'crypto', id: 'tick', name: 'Tick', codes: [COMPONENT_BACKGROUND_CODE], hosting: 'component', module: COMPONENT_BACKGROUND_MODULE, hash: sha256(files[COMPONENT_BACKGROUND_MODULE]), background: true }
  ]
}

/** The site as a bundle: every file under files/, an entry page, and the manifest that declares both integrations. @returns {Record<string, string | Uint8Array>} path -> content */
export function componentBackgroundSiteFiles ({ version = '1.0.0' } = {}) {
  const files = componentBackgroundFiles()
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Tick</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>A site whose integration keeps running in a WebAssembly component.</body>')
  return {
    ...files,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'component.background.example',
      name: 'Tick site',
      version,
      entry: 'index.html',
      assets: Object.keys(files),
      capabilities: {},
      standards: [COMPONENT_BACKGROUND_CODE],
      integrations: componentBackgroundIntegrations()
    })
  }
}
