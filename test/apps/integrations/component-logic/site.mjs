// The files of the logic component's site: a standard that defines CALC_0_1@component-logic.eth and a crypto integration that
// provides it from a WebAssembly component, whose jco output sits beside the module. Read from files/ (see BUILD.md for how the
// binaries are made), with the hashes the declarations state worked out from the bytes, so they cannot drift from the files.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const COMPONENT_LOGIC_SITE = 'component-logic.eth'
export const COMPONENT_LOGIC_CODE = 'CALC_0_1@component-logic.eth'
export const COMPONENT_LOGIC_MODULE = 'logic/component-logic.wasm'
export const COMPONENT_LOGIC_STANDARD = 'standards/calc-0-1.json'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function componentLogicFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), new Uint8Array(readFileSync(path))]))
}

/**
 * The declarations of the site. `hosting` of the crypto integration is `component`; `uses` lists the codes its `relay` may ask
 * for, none of them by default.
 * @returns {object[]}
 */
export function componentLogicIntegrations ({ uses = [] } = {}) {
  const files = componentLogicFiles()
  return [
    { type: 'standard', id: 'calc-standard', name: 'Calculator standard', code: COMPONENT_LOGIC_CODE, module: COMPONENT_LOGIC_STANDARD, hash: sha256(files[COMPONENT_LOGIC_STANDARD]) },
    {
      type: 'crypto',
      id: 'calc',
      name: 'Calculator',
      codes: [COMPONENT_LOGIC_CODE],
      hosting: 'component',
      module: COMPONENT_LOGIC_MODULE,
      hash: sha256(files[COMPONENT_LOGIC_MODULE]),
      ...(uses.length === 0 ? {} : { uses: uses.map((code) => ({ code, why: 'The relay asks it.' })) })
    }
  ]
}

/** The entry page's script: it calls a function of a code through `orivon.use` when told to by a message, and keeps what came of it for the spec to read. */
const APP_SCRIPT = `document.body.dataset.app = 'ran'
window.addEventListener('message', (event) => {
  const ask = event.data && event.data.call
  if (!ask) return
  window.__call = undefined
  orivon.use([ask.code]).then(([handle]) => handle[ask.fn](...ask.args)).then(
    (value) => { window.__call = { value } },
    (error) => { window.__call = { error: error.code || String(error), message: String(error.message) } }
  )
})`

/**
 * The site as a bundle: every file under files/, an entry page that asks for a code on request, and the manifest that declares both integrations.
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
/** @param {{ version?: string, uses?: string[], integrations?: object[] }} [options] */
export function componentLogicSiteFiles ({ version = '1.0.0', uses = [], integrations = componentLogicIntegrations({ uses }) } = {}) {
  const files = componentLogicFiles()
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Calculator</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>A site whose integration computes in a WebAssembly component.<script src="app.js"></script></body>')
  const page = { 'app.js': new TextEncoder().encode(APP_SCRIPT) }
  return {
    ...files,
    ...page,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'component.logic.example',
      name: 'Calculator site',
      version,
      entry: 'index.html',
      assets: [...Object.keys(files), ...Object.keys(page)],
      capabilities: {},
      standards: [COMPONENT_LOGIC_CODE],
      integrations
    })
  }
}
