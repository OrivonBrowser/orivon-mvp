// The files of a site that offers the Ethereum read node of ../node-pages/eth/ as two declarations hosted as `worker`: the same script, with
// `window` standing for the Worker's own scope, which is all the page script asks of a page.
import { ethNodePageFiles } from '../node-pages/eth-site.mjs'

/** The addresses the script of a Worker is asked about to watch it: one whose reading never ends, one that answers what it could reach, and one that answers what of the platform it still names. */
export const WORKER_NODE_ADDRESSES = Object.freeze({
  spin: '0x00000000000000000000000000000000000000e3',
  reach: '0x00000000000000000000000000000000000000e4',
  left: '0x00000000000000000000000000000000000000e5'
})

export const WORKER_NODE_IDS = Object.freeze(['node', 'node-second'])

/**
 * @param {{ version?: string, appId?: string }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function workerNodeSiteFiles ({ version = '1.0.0', appId = 'worker.node.example' } = {}) {
  const pages = ethNodePageFiles()
  const files = { ...pages, 'host.js': `self.window = self\n${pages['table.js'] ?? ''}\n${pages['node.js']}` }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Worker node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: WORKER_NODE_IDS.map((id) => ({ type: 'network-node', id, name: `Chain ${id}`, hosting: 'worker', entry: 'host.js', codes: ['ETH_NET_0_1_READONLY'] }))
    })
  }
}
