// The files of a packet that offers a page-hosted network node that holds a loopback port: its page takes the port its declaration lists, as a node page does, and relays each connection to a
// stand-in server a spec runs on another port (the one `tcp.connect` pattern it lists), so the browser's gate, the broker's refusal of the port and the verifier host's read are tried against
// a node that is ready only because its page holds the port. The node answers the one code its listing carries and holds nothing (`local-node/node.js`); the listing holds no other packet, so no other row reads through it and the identity
// of the node is neutral. The page carries the probes of `btc/probe.js`, so a spec can ask the host what its install granted. The node the build carries listens on the port its own declaration names, which
// is why a spec lists this packet to put its own stand-in behind another. A spec that needs a second integration beside the node, as a package holds a node and its reader, hands that integration's files and
// declaration in (`companion`): they become files and an integration of the same packet, so the two are of one origin. A spec for one package's own node may hand in the code and the script the page
// answers it with (`node`), and its name.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./node-port/', import.meta.url))
const PROBES = fileURLToPath(new URL('./btc/probe.js', import.meta.url))
const HOLDS_NOTHING = fileURLToPath(new URL('./local-node/node.js', import.meta.url))

/** The loopback port the fixture declares unless a spec names another, apart from the one a shipped node holds. */
export const FIXTURE_NODE_PORT = 24_590
/** The code the node answers unless a spec hands in another. A package of the browser may ask the same code, so the node is neutral only because the listing it stands in carries no other packet. */
export const PORT_NODE_CODE = 'BTC_NET_0_1_READONLY'
/** The name of the node's row. It holds none of the words the browser reserves for its own sources ("fixture" is one). */
export const PORT_NODE_NAME = 'Pebble port node'
/** The id of the packet's app, and of the node's declaration in it. */
export const PORT_NODE_APP_ID = 'orivon.node-port-fixture'
export const PORT_NODE_DECLARATION = 'node'

/**
 * @param {number} [port] the loopback port the declaration lists in `tcp.listen.local`, which the page listens on
 * @param {{ standIn?: number, hold?: boolean | 'when-told', askConnect?: boolean, companion?: { files: Record<string, string>, integration: object }, node?: { code: string, script: string, name?: string } }} [options] `standIn`: the loopback port of the server each accepted connection is
 *   relayed to, which the declaration lists in `tcp.connect`; `hold: false`: the page declares the port and never takes it, so no listener answers there and the node stays starting, and `hold: 'when-told'`: it takes the port once a spec calls the page's `takePort`; `askConnect`: the declaration lists `*:*` in `tcp.connect`
 *   (which covers no loopback or private address) and says `askConnect`, so the page may dial any public server and is asked at its dial about one address on this computer or a home network, as a node the person points at a server of their own is;
 *   `companion`: the files (path without a leading slash ->
 *   content) and the declaration of an integration the packet offers beside the node, so it is of the node's origin and the two share the port the node holds; `node`: the code the node declares, the script the page provides it with, and its name
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function nodePortSiteFiles (port = FIXTURE_NODE_PORT, { standIn, hold = true, askConnect = false, companion, node } = {}) {
  const held = {
    ...siteFiles(ROOT),
    'probe.js': readFileSync(PROBES, 'utf8'),
    'provides.js': node?.script ?? readFileSync(HOLDS_NOTHING, 'utf8'),
    'config.js': `window.NODE_CONFIG = ${JSON.stringify({ port, standIn: standIn ?? null, hold })}\n`,
    ...companion?.files
  }
  const name = node?.name ?? PORT_NODE_NAME
  const connect = [...(askConnect ? ['*:*'] : []), ...(standIn === undefined ? [] : [`127.0.0.1:${String(standIn)}`])]
  return {
    ...held,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: PORT_NODE_APP_ID,
      name,
      version: '1.0.0',
      entry: 'index.html',
      assets: Object.keys(held).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{
        type: 'network-node',
        id: PORT_NODE_DECLARATION,
        name,
        hosting: 'page',
        background: true,
        local: true,
        codes: [node?.code ?? PORT_NODE_CODE],
        entry: 'index.html',
        capabilities: { net: { tcp: { listen: { local: [String(port)] }, ...(connect.length === 0 ? {} : { connect }), ...(askConnect ? { askConnect: true } : {}) } } }
      }, ...(companion === undefined ? [] : [companion.integration])]
    })
  }
}
