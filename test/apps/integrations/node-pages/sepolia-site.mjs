// The files of a site that offers a Sepolia node (a page that answers the browser's own calls of a test network from a service). `rpc` is the
// service's address, written into the page's configuration.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./sepolia/', import.meta.url))

/**
 * `capabilities` is the node's own, as for `boltz-site.mjs`: the servers it reaches are the patterns it lists.
 * @param {{ rpc: string, version?: string, capabilities?: Record<string, unknown> }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function sepoliaNodeSiteFiles ({ rpc, version = '1.0.0', capabilities }) {
  const files = {
    ...siteFiles(ROOT),
    'config.js': `window.NODE_CONFIG = ${JSON.stringify({ rpc })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'sepolia.node.example',
      name: 'Sepolia node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'network-node', id: 'node', name: 'Sepolia node', codes: ['SEPOLIA_NET_0_1'], entry: 'index.html', ...(capabilities === undefined ? {} : { capabilities }) }
      ]
    })
  }
}
