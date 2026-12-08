// The files of a site whose one integration brings a server for the records of one record type (`arw` unless told) and has no page: a row of "Load sites from" that a protocol reading servers reads. `endpoint` is the
// server's origin, written into the declaration. A fixture server stands behind it in a spec.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

export const ENDPOINT_INTEGRATION_ID = 'gw'
export const ENDPOINT_NAME = 'Fixture server'
/** The record type the server's records are of: one no built-in integration holds the scheme of, so the fixture protocol that holds it is the one that reads them. */
export const ENDPOINT_RECORD = 'arw'

/**
 * @param {{ endpoint: string, record?: string, appId?: string, version?: string }} options `record`: the record type the server serves; only the protocol that holds the scheme of that name reads it
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function endpointRowSiteFiles ({ endpoint, record = ENDPOINT_RECORD, appId = 'fixture.endpoint.example', version = '1.0.0' }) {
  const files = siteFiles(ROOT)
  // A manifest lists `assets` only when there are files besides the entry: an empty list is refused, so the field is left out.
  const assets = Object.keys(files).filter((path) => path !== 'index.html')
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Endpoint row site',
      version,
      entry: 'index.html',
      ...(assets.length === 0 ? {} : { assets }),
      capabilities: {},
      // The install runs a data source only as a page, so a server is declared as one that names no page (`hosting: 'page'`, an `endpoint`, no `entry`), as the install plan's tests do.
      integrations: [{ type: 'data-gathering', id: ENDPOINT_INTEGRATION_ID, name: ENDPOINT_NAME, hosting: 'page', records: [record], endpoint }]
    })
  }
}
