// The files of a site whose one integration brings a server for the records of IPFS and has no page: a row of "Load sites from" that a protocol reading servers reads. `endpoint` is the
// server's origin, written into the declaration. A fixture server stands behind it in a spec.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const ENDPOINT_INTEGRATION_ID = 'gw'
export const ENDPOINT_NAME = 'Fixture server'

/**
 * @param {{ endpoint: string, appId?: string, version?: string }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function endpointRowSiteFiles ({ endpoint, appId = 'fixture.endpoint.example', version = '1.0.0' }) {
  const files = siteFiles(ROOT)
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Endpoint row site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'data-gathering', id: ENDPOINT_INTEGRATION_ID, name: ENDPOINT_NAME, records: ['ipfs'], endpoint }]
    })
  }
}
