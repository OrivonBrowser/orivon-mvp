// The files of a site whose integration reads Swarm content for the sites that call it: it defines RELAY_0_1@swarm-relay.eth, whose one
// function reads a file with SWARM_0_1 inside the call it answers, and offers one page that answers it. Read from files/, with the hash the
// declaration states worked out from the bytes, so it cannot drift.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const RELAY_SITE = 'swarm-relay.eth'
export const RELAY_CODE = 'RELAY_0_1@swarm-relay.eth'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function swarmRelaySiteFiles () {
  return siteFiles(ROOT, { bytes: true })
}

/**
 * The declarations of the site: the standard of the relay and the page that answers it from SWARM_0_1.
 * @returns {object[]}
 */
export function swarmRelaySiteIntegrations () {
  const files = swarmRelaySiteFiles()
  return [
    { type: 'standard', id: 'relay-standard', name: 'Swarm relay standard', code: RELAY_CODE, module: 'standards/relay-0-1.json', hash: sha256(files['standards/relay-0-1.json']) },
    { type: 'network-node', id: 'relay', name: 'Swarm relay node', codes: [RELAY_CODE], entry: 'relay.html', uses: [{ code: 'SWARM_0_1', why: 'It reads Swarm content for the sites that use it.' }] }
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function swarmRelaySiteBundle ({ version = '1.0.0' } = {}) {
  const files = swarmRelaySiteFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'swarm-relay.example',
      name: 'Swarm relay site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [RELAY_CODE],
      integrations: swarmRelaySiteIntegrations()
    })
  }
}
