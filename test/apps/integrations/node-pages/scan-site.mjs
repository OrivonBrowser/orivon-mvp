// The files of the node page of node-pages/scan/ and the two integrations that declare it: the standard `SCAN_0_1@scans.eth`, whose group `publish` is confirmed for
// `publish` with the check reading what an upload holds through the browser-only group `scan`, and the page that answers both. The files are served from a site that
// declares them beside its own (the confirm site's), so a spec installs them with the rest.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./scan/', import.meta.url))

export const SCAN_CODE = 'SCAN_0_1@scans.eth'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** @returns {Record<string, Uint8Array>} path (no leading slash, `scan/` prefix) -> bytes */
export function scanNodeFiles () {
  return Object.fromEntries(Object.entries(siteFiles(ROOT, { bytes: true })).map(([path, bytes]) => [`scan/${path}`, bytes]))
}

/** @returns {object[]} the declarations: the standard and the network node that answers it */
export function scanNodeIntegrations () {
  const files = scanNodeFiles()
  return [
    { type: 'standard', id: 'scan-standard', name: 'Scanned publishing standard', code: SCAN_CODE, module: 'scan/standards/scan-0-1.json', hash: sha256(files['scan/standards/scan-0-1.json']) },
    { type: 'network-node', id: 'scan', name: 'Scan node', codes: [SCAN_CODE], entry: 'scan/index.html' }
  ]
}
