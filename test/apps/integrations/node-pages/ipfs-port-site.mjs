// The files of a packet that offers a page-hosted IPFS network node which only declares the loopback port it would hold: a spec starts its own stand-in server on
// that port, so the browser's gate and its Settings row are tried against a node the page never starts. The node the build carries listens on the port its own
// declaration names, which a stand-in cannot take while the page holds it.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./ipfs-port/', import.meta.url))

/** The loopback port the fixture declares, apart from the one the shipped node holds. */
export const FIXTURE_NODE_PORT = 24_590

/**
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function ipfsPortSiteFiles () {
  const held = siteFiles(ROOT)
  return {
    ...held,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'orivon.ipfs-port-fixture',
      name: 'IPFS node fixture',
      version: '1.0.0',
      entry: 'index.html',
      assets: Object.keys(held).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{
        type: 'network-node',
        id: 'node',
        name: 'IPFS node fixture',
        hosting: 'page',
        background: true,
        local: true,
        codes: ['IPFS_0_1'],
        entry: 'index.html',
        capabilities: { net: { tcp: { listen: { local: [String(FIXTURE_NODE_PORT)] } } } }
      }]
    })
  }
}
