// The files of a site that offers a Bitcoin read node (a page that answers from a block explorer) and, beside it, a resolver of its own
// that holds no network: the two are installed together, each with an identity and a host of its own. `esplora` is the explorer's
// address, written into the page's configuration.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @param {{ esplora: string, version?: string }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function btcNodeSiteFiles ({ esplora, version = '1.0.0' }) {
  const files = {
    ...Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')])),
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
        { type: 'network-node', id: 'node', name: 'Bitcoin node', codes: ['BTC_NET_0_1_READONLY'], entry: 'index.html' },
        { type: 'name-resolution', id: 'resolver', name: 'Resolver', namespaces: ['.btcnode'], entry: 'logic.html' }
      ]
    })
  }
}
