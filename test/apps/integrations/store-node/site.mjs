// The files of a site whose integration stores data on Ethereum for the sites that ask it: a network node that opens no connection of its own (it declares no
// socket kind), uses ETH_0_1_PLAN, the one group it calls, and answers STORE_0_1@store.eth by asking the browser to send the plan it was handed. Read from files/,
// with the hash the standard's declaration states worked out from the bytes, so it cannot drift.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { connectCapabilities, siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const STORE_SITE = 'store.eth'
export const STORE_CODE = 'STORE_0_1@store.eth'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** The code a site defines: a code can be defined only by the site it names, so each site that serves this node names itself. */
const codeOf = (site) => `STORE_0_1@${site}`

/**
 * The files of the node and its standard as `site` serves them: the code in them names `site` as its definer.
 * @param {string} [site]
 * @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes
 */
export function storeNodeFiles (site = STORE_SITE) {
  const files = siteFiles(ROOT, { bytes: true })
  if (site === STORE_SITE) return files
  return Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, /\.(json|js|html)$/.test(path) ? new TextEncoder().encode(new TextDecoder().decode(bytes).replaceAll(`@${STORE_SITE}`, `@${site}`)) : bytes]))
}

/**
 * The declarations of the site: the standard, and the node that answers it and uses the wallet's plan group. `net` names a server when a spec asks for a node that
 * has connections of its own: the node then declares a socket kind for it. `use` is the wallet code the node uses, for a spec that asks for one an install refuses.
 * @param {{ site?: string, net?: { server: string, why: string }[], use?: string }} [options]
 * @returns {object[]}
 */
export function storeNodeIntegrations ({ site = STORE_SITE, net = [], use = 'ETH_0_1_PLAN' } = {}) {
  const files = storeNodeFiles(site)
  const code = codeOf(site)
  return [
    { type: 'standard', id: 'store-standard', name: 'Store relay standard', code, module: 'standards/store-0-1.json', hash: sha256(files['standards/store-0-1.json']) },
    { type: 'network-node', id: 'store', name: 'Store node', codes: [code], entry: 'node.html', ...(net.length === 0 ? {} : { capabilities: connectCapabilities(...net.map(({ server }) => server)) }), uses: [{ code: use, why: 'It stores data for the sites that ask it, after you confirm.' }] }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * The package name is the site's own: a browser lets only the first site that added a package of a name add to it.
 * @param {{ site?: string, version?: string, net?: { server: string, why: string }[], use?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function storeNodeBundle ({ site = STORE_SITE, version = '1.0.0', net = [], use = 'ETH_0_1_PLAN' } = {}) {
  const files = storeNodeFiles(site)
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: site === STORE_SITE ? 'store.example' : `${site}.example`,
      name: 'Store site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [codeOf(site)],
      integrations: storeNodeIntegrations({ site, net, use })
    })
  }
}
