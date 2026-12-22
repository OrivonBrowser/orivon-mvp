// The files of a site that offers one tunnel integration: a page that relays each stream the browser asks it to open through its own
// sockets (files/relay.js). Read from files/ as the bundle an integration host serves. The sockets it may open are the ones its declaration names: it
// connects to a loopback address only when a `tcp.connect` pattern names that address and port.
import { fileURLToPath } from 'node:url'
import { connectCapabilities, siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The loopback ports a relay that carries datagrams binds its channels on, one each. */
export const DATAGRAM_PORTS = { first: 24610, last: 24629 }

/**
 * @param {{ version?: string, connect?: string[], datagrams?: string[] }} [options] `connect`: the addresses (`host:port`) the tunnel may dial, each declared as a `tcp.connect` pattern; none declares no network kind.
 *   `datagrams`: the addresses (`host:port`) it may send datagrams to; given, the tunnel carries `udp` and gives an opener of datagram channels
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function relayTunnelSiteFiles ({ version = '1.0.0', connect = [], datagrams = [] } = {}) {
  const files = siteFiles(ROOT)
  if (datagrams.length > 0) {
    files['udp.js'] = `window.__datagramPorts = ${String(DATAGRAM_PORTS.first)}\n`
    files['index.html'] = files['index.html'].replace('<script src="/relay.js">', '<script src="/udp.js"></script>\n<script src="/relay.js">')
  }
  const net = connect.length === 0 ? undefined : connectCapabilities(...connect).net
  const udp = datagrams.length === 0 ? undefined : { bind: { local: [`${String(DATAGRAM_PORTS.first)}-${String(DATAGRAM_PORTS.last)}`] }, send: datagrams }
  const capabilities = net === undefined && udp === undefined ? undefined : { net: { ...net, ...(udp === undefined ? {} : { udp }) } }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'relay.tunnel.example',
      name: 'Relay tunnel site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'tunnel', id: 'relay', name: 'Relay tunnel', kinds: udp === undefined ? ['tcp'] : ['tcp', 'udp'], entry: 'index.html', ...(capabilities === undefined ? {} : { capabilities }) }]
    })
  }
}
