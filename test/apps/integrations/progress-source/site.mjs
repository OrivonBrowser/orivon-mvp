// The files of a site that offers one data source for Arweave records, a page that reports its progress while it mounts. `store` is the
// address of the store it reads from and `gate` the address whose answer it waits for, both written into its configuration and both named
// by the `tcp.connect` patterns the source declares, since the page reaches each over its own sockets.
import { fileURLToPath } from 'node:url'
import { connectCapabilities, siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/**
 * @param {{ store: string, gate: string, version?: string, nested?: string }} options `nested`: an address whose balance the source's mount reads from the person's Ethereum nodes before it waits for the gate, so that a node answering inside the mount can say what it is doing
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function progressSourceSiteFiles ({ store, gate, version = '1.0.0', nested }) {
  const files = {
    ...siteFiles(ROOT),
    'config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store, gate, ...(nested === undefined ? {} : { nested }) })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'progress.source.example',
      name: 'Chunk reporter site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'data-gathering', id: 'progress-source', name: 'Chunk reporter', records: ['arw'], entry: 'index.html', capabilities: connectCapabilities(store, gate), ...(nested === undefined ? {} : { uses: [{ code: 'ETH_NET_0_1', why: 'To read a balance while it loads a site.' }] }) }
      ]
    })
  }
}
