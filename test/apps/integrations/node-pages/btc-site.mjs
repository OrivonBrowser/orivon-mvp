// The files of a site that offers a Bitcoin read node (a page that answers from a block explorer) and, beside it, a resolver of its own
// that holds no network: the two are installed together, each with an identity and a host of its own. `esplora` is the explorer's
// address, written into the page's configuration.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./btc/', import.meta.url))

/**
 * `net` is the node's declared list of servers: absent, it reaches any public server; given, only those. `capabilities` is the node's own
 * `capabilities`, as a site's manifest declares them: each kind it lists is asked at install and held by the node's principal.
 * @param {{ esplora: string, version?: string, net?: Array<{ server: string, optional?: boolean, why: string }>, capabilities?: Record<string, unknown> }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function btcNodeSiteFiles ({ esplora, version = '1.0.0', net, capabilities }) {
  const files = {
    ...siteFiles(ROOT),
    'config.js': `window.NODE_CONFIG = ${JSON.stringify({ esplora })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'btc.node.example',
      name: 'Bitcoin node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'network-node', id: 'node', name: 'Bitcoin node', codes: ['BTC_NET_0_1_READONLY'], entry: 'index.html', ...(net === undefined ? {} : { net }), ...(capabilities === undefined ? {} : { capabilities }) },
        { type: 'name-resolution', id: 'resolver', name: 'Resolver', namespaces: ['.btcnode'], entry: 'logic.html' }
      ]
    })
  }
}
