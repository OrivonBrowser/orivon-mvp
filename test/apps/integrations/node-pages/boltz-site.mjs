// The files of a site that offers a Boltz node (a page that answers the browser's own swaps from a Boltz API). `boltz` is the service's
// address, written into the page's configuration.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./boltz/', import.meta.url))

/**
 * `net` is the node's declared list of servers: absent, it reaches any public server; given, only those.
 * @param {{ boltz: string, version?: string, net?: Array<{ server: string, optional?: boolean, why: string }> }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function boltzNodeSiteFiles ({ boltz, version = '1.0.0', net }) {
  const files = {
    ...siteFiles(ROOT),
    'config.js': `window.NODE_CONFIG = ${JSON.stringify({ boltz })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'boltz.node.example',
      name: 'Boltz node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'network-node', id: 'node', name: 'Boltz node', codes: ['BOLTZ_NET_0_1'], entry: 'index.html', ...(net === undefined ? {} : { net }) }
      ]
    })
  }
}
