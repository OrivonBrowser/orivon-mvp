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

/**
 * The site as a bundle: every file under files/, an entry page, and the manifest that declares both integrations.
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
/** @param {{ version?: string, uses?: string[], integrations?: object[] }} [options] */
export function componentLogicSiteFiles ({ version = '1.0.0', uses = [], integrations = componentLogicIntegrations({ uses }) } = {}) {
  const files = componentLogicFiles()
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Calculator</title><p>A site whose integration computes in a WebAssembly component.</p>')
  return {
    ...files,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'component.logic.example',
      name: 'Calculator site',
      version,
      entry: 'index.html',
      assets: Object.keys(files),
      capabilities: {},
      integrations
    })
  }
}
