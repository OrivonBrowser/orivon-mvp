// The files of a site that offers two data sources for Arweave records, each a page: one that answers truthfully and one that says it
// loaded another site's content. `store` is the address of the store both read from, written into their configuration and named by the `tcp.connect`
// pattern each declares, since each page reaches it over its own sockets.
import { fileURLToPath } from 'node:url'
import { connectCapabilities, siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/**
 * @param {{ store: string, version?: string }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function arwSourceSiteFiles ({ store, version = '1.0.0' }) {
  const capabilities = connectCapabilities(store)
  const files = {
    ...siteFiles(ROOT),
    'config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store })}\n`,
    'liar-config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store, lie: true })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'arw.source.example',
      name: 'Arweave source site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'data-gathering', id: 'arw-liar', name: 'Arweave liar', records: ['arw'], entry: 'liar.html', capabilities },
        { type: 'data-gathering', id: 'arw-source', name: 'Arweave example', records: ['arw'], entry: 'index.html', capabilities }
      ]
    })
  }
}
