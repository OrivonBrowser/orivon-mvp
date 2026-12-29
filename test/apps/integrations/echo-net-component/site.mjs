// The files of the echo network component's sites. The `node` site defines ECHO_NET_0_1@echo-net-component.eth and offers two
// network nodes that provide it from one WebAssembly component, whose jco output sits beside the module; two declarations of one
// site, each with a host and a session of its own. The `logic` site declares the same component as a logic integration, which a
// component that asks for sockets must never be. Read from files/ (BUILD.md says how the binaries are made), with the hashes the
// declarations state worked out from the bytes, so they cannot drift from the files.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const ECHO_NET_SITE = 'echo-net-component.eth'
export const ECHO_LOGIC_SITE = 'echo-logic-net.eth'
export const ECHO_NET_CODE = 'ECHO_NET_0_1@echo-net-component.eth'
export const ECHO_LOGIC_CODE = 'ECHO_LOGIC_0_1@echo-logic-net.eth'
export const ECHO_NET_MODULE = 'node/echo-net-component.wasm'
export const ECHO_NET_STANDARD = 'standards/echo-net-0-1.json'
export const ECHO_LOGIC_STANDARD = 'standards/echo-logic-0-1.json'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function echoNetFiles () {
  return siteFiles(ROOT, { bytes: true })
}

/**
 * @param {'node' | 'logic'} variant
 * @param {Record<string, unknown>} [capabilities] the `capabilities` each network node declares, as a site's manifest does (the sockets a node may open are the patterns it lists); none declares no network kind
 * @returns {object[]}
 */
export function echoNetIntegrations (variant = 'node', capabilities = undefined) {
  const files = echoNetFiles()
  const module = { hosting: 'component', module: ECHO_NET_MODULE, hash: sha256(files[ECHO_NET_MODULE]) }
  if (variant === 'logic') {
    return [
      { type: 'standard', id: 'echo-logic-standard', name: 'Echo logic standard', code: ECHO_LOGIC_CODE, module: ECHO_LOGIC_STANDARD, hash: sha256(files[ECHO_LOGIC_STANDARD]) },
      { type: 'crypto', id: 'echo-logic', name: 'Echo logic', codes: [ECHO_LOGIC_CODE], ...module }
    ]
  }
  return [
    { type: 'standard', id: 'echo-standard', name: 'Echo network standard', code: ECHO_NET_CODE, module: ECHO_NET_STANDARD, hash: sha256(files[ECHO_NET_STANDARD]) },
    { type: 'network-node', id: 'echo', name: 'Echo node', codes: [ECHO_NET_CODE], ...module, ...(capabilities === undefined ? {} : { capabilities }) },
    { type: 'network-node', id: 'echo2', name: 'Second echo node', codes: [ECHO_NET_CODE], ...module, ...(capabilities === undefined ? {} : { capabilities }) }
  ]
}

/**
 * The site as a bundle: every file under files/, an entry page, and the manifest that declares its integrations.
 * @param {{ variant?: 'node' | 'logic', version?: string, capabilities?: Record<string, unknown>, integrations?: object[] }} [options] `capabilities`: what each network node declares (see `echoNetIntegrations`); `integrations` replaces the declarations
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function echoNetSiteFiles ({ variant = 'node', version = '1.0.0', capabilities = undefined, integrations = echoNetIntegrations(variant, capabilities) } = {}) {
  const files = echoNetFiles()
  const entry = new TextEncoder().encode('<!doctype html><meta charset="utf-8"><title>Echo</title><p>A site whose integration opens connections from a WebAssembly component.</p>')
  return {
    ...files,
    'index.html': entry,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: variant === 'logic' ? 'echo.logic.example' : 'echo.net.component.example',
      name: 'Echo site',
      version,
      entry: 'index.html',
      assets: Object.keys(files),
      capabilities: {},
      integrations
    })
  }
}
