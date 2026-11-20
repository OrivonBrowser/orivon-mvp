// The files of the logic component's site: a standard that defines CALC_0_1@component-logic.eth and a crypto integration that
// provides it from a WebAssembly component, whose jco output sits beside the module. With `echo`, the same component is also declared
// as a network node, which holds no keys and so may ask for a code the site defines, and a page of the site answers that code. Read
// from files/ (see BUILD.md for how the binaries are made), with the hashes the declarations state worked out from the bytes, so they
// cannot drift from the files.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const COMPONENT_LOGIC_SITE = 'component-logic.eth'
export const COMPONENT_LOGIC_CODE = 'CALC_0_1@component-logic.eth'
export const COMPONENT_LOGIC_MODULE = 'logic/component-logic.wasm'
export const COMPONENT_LOGIC_STANDARD = 'standards/calc-0-1.json'
export const COMPONENT_LOGIC_RELAY_CODE = 'RELAY_0_1@component-logic.eth'
export const COMPONENT_LOGIC_ECHO_CODE = 'ECHO_0_1@component-logic.eth'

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
 * for, none of them by default. With `echo`, a page of the site (`echo.html`) answers ECHO_0_1@component-logic.eth with a text, and
 * the same component is declared as a network node that provides RELAY_0_1@component-logic.eth and uses the echo code.
 * @returns {object[]}
 */
export function componentLogicIntegrations ({ uses = [], echo = false } = {}) {
  const files = componentLogicFiles()
  const module = { hosting: 'component', module: COMPONENT_LOGIC_MODULE, hash: sha256(files[COMPONENT_LOGIC_MODULE]) }
  const standard = (id, name, code, path) => ({ type: 'standard', id, name, code, module: path, hash: sha256(files[path]) })
  return [
    standard('calc-standard', 'Calculator standard', COMPONENT_LOGIC_CODE, COMPONENT_LOGIC_STANDARD),
    {
      type: 'crypto',
      id: 'calc',
      name: 'Calculator',
      codes: [COMPONENT_LOGIC_CODE],
      ...module,
      ...(uses.length === 0 ? {} : { uses: uses.map((code) => ({ code, why: 'The relay asks it.' })) })
    },
    ...(!echo ? [] : [
      standard('echo-standard', 'Echo standard', COMPONENT_LOGIC_ECHO_CODE, 'standards/echo-0-1.json'),
      standard('relay-standard', 'Relay standard', COMPONENT_LOGIC_RELAY_CODE, 'standards/relay-0-1.json'),
      { type: 'network-node', id: 'echo', name: 'Echo', codes: [COMPONENT_LOGIC_ECHO_CODE], entry: 'echo.html' },
      { type: 'network-node', id: 'relay', name: 'Relay', codes: [COMPONENT_LOGIC_RELAY_CODE], ...module, uses: [{ code: COMPONENT_LOGIC_ECHO_CODE, why: 'The relay asks it.' }] }
    ])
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
/** @param {{ appId?: string, version?: string, uses?: string[], echo?: boolean, integrations?: object[] }} [options] `appId` is the package name the manifest declares; a second copy added to one browser needs another. */
export function componentLogicSiteFiles ({ appId = 'component.logic.example', version = '1.0.0', uses = [], echo = false, integrations = componentLogicIntegrations({ uses, echo }) } = {}) {
  const files = componentLogicFiles()
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Calculator</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>A site whose integration computes in a WebAssembly component.<script src="app.js"></script></body>')
  const page = { 'app.js': new TextEncoder().encode(APP_SCRIPT) }
  return {
    ...files,
    ...page,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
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
