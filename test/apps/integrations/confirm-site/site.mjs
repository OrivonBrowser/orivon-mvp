// The files of a site whose integration publishes only when the person confirms each call: it defines CONFIRM_0_1@confirms.eth, whose
// group `publish` is marked "confirm each call" for `announce` (which names an address) and `ping` (which names none), and offers one
// page that answers it and records every call it is asked. Read from files/, with the hash the declaration states worked out from the
// bytes, so it cannot drift.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'
import { SCAN_CODE, scanNodeFiles, scanNodeIntegrations } from '../node-pages/scan-site.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const CONFIRM_SITE = 'confirms.eth'
export const CONFIRM_CODE = 'CONFIRM_0_1@confirms.eth'
export { SCAN_CODE }

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash) -> bytes */
export function confirmSiteFiles () {
  return { ...siteFiles(ROOT, { bytes: true }), ...scanNodeFiles() }
}

/**
 * The declarations of the site: the standard and the page that answers it.
 * @returns {object[]}
 */
export function confirmSiteIntegrations () {
  const files = confirmSiteFiles()
  return [
    { type: 'standard', id: 'confirm-standard', name: 'Confirmed publishing standard', code: CONFIRM_CODE, module: 'standards/confirm-0-1.json', hash: sha256(files['standards/confirm-0-1.json']) },
    { type: 'network-node', id: 'confirm', name: 'Confirm node', codes: [CONFIRM_CODE], entry: 'node.html' },
    ...scanNodeIntegrations()
  ]
}

/**
 * The site as a bundle: every file under files/ and the manifest that declares the integrations.
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string | Uint8Array>} path -> content
 */
export function confirmSiteBundle ({ version = '1.0.0' } = {}) {
  const files = confirmSiteFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'confirms.example',
      name: 'Confirms site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      standards: [CONFIRM_CODE, SCAN_CODE],
      integrations: confirmSiteIntegrations()
    })
  }
}
