// The files of a site that offers a Boltz node (a page that answers the browser's own swaps from a Boltz API). `boltz` is the service's
// address, written into the page's configuration.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./boltz/', import.meta.url))

/**
 * `capabilities` is the node's own `capabilities`, as a site's manifest declares them: the servers it reaches are the patterns it lists
 * (`{ net: { https: { connect: ['api.example.org:443'] } } }`), each asked at install and held by the node's principal. Absent, it reaches none.
 * @param {{ boltz: string, version?: string, capabilities?: Record<string, unknown> }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function boltzNodeSiteFiles ({ boltz, version = '1.0.0', capabilities }) {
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
        { type: 'network-node', id: 'node', name: 'Boltz node', codes: ['BOLTZ_NET_0_1'], entry: 'index.html', ...(capabilities === undefined ? {} : { capabilities }) }
      ]
    })
  }
}
