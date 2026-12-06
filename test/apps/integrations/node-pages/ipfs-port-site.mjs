// The files of a packet that offers a page-hosted IPFS network node: its page takes the loopback port its declaration lists, as a node page does, and relays each connection to a
// stand-in server a spec runs on another port (the one `tcp.connect` pattern it lists), so the browser's gate, its Settings row and the verifier host's read are tried against a node
// that is ready only because its page holds the port. The page carries the probes of `btc/probe.js`, so a spec can ask the host what its install granted. The node the build carries
// listens on the port its own declaration names, which is why a spec lists this packet to put its own stand-in behind another. A spec that needs the IPFS reader beside the node, as the
// package holds both, hands the reader's files and declaration in (`reader`): they become files and an integration of the same packet, so the reader and the node are of one origin.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./ipfs-port/', import.meta.url))
const PROBES = fileURLToPath(new URL('./btc/probe.js', import.meta.url))

/** The loopback port the fixture declares unless a spec names another, apart from the one the shipped node holds. */
export const FIXTURE_NODE_PORT = 24_590

/**
 * @param {number} [port] the loopback port the declaration lists in `tcp.listen.local`, which the page listens on
 * @param {{ standIn?: number, hold?: boolean, reader?: { files: Record<string, string>, integration: object } }} [options] `standIn`: the loopback port of the server each accepted connection is relayed to, which the declaration lists in `tcp.connect`;
 *   `hold: false`: the page declares the port and never takes it, so no listener answers there and the node stays starting; `reader`: the files (path without a leading slash -> content) and the
 *   declaration of an integration the packet offers beside the node, so it is of the node's origin and the two share the port the node holds
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function ipfsPortSiteFiles (port = FIXTURE_NODE_PORT, { standIn, hold = true, reader } = {}) {
  const held = {
    ...siteFiles(ROOT),
    'probe.js': readFileSync(PROBES, 'utf8'),
    'config.js': `window.NODE_CONFIG = ${JSON.stringify({ port, standIn: standIn ?? null, hold })}\n`,
    ...reader?.files
  }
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
        capabilities: { net: { tcp: { listen: { local: [String(port)] }, ...(standIn === undefined ? {} : { connect: [`127.0.0.1:${String(standIn)}`] }) } } }
      }, ...(reader === undefined ? [] : [reader.integration])]
    })
  }
}
