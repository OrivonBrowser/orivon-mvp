// The files of a site that offers one tunnel integration which answers for names the machine cannot resolve: it relays each stream
// to the address a map gives for the host it was asked for, and to the target itself when the map has none. Built on
// the relay tunnel (site.mjs), so a spec can serve a site under a name no resolver knows and read, in the tunnel's own record,
// which name it was asked for. It declares a `tcp.connect` pattern for each address its map names, since a loopback address is reached only by a pattern that names it.
import { relayTunnelSiteFiles } from './site.mjs'

const RELAY = `// Relays every stream through the page's own sockets, to the address names.js gives for the target's host when it gives one.
window.__relayed = []

window.orivonIntegration.provideTunnel(async (target) => {
  const dialed = window.__names[target.host] ?? { host: target.host, port: target.port }
  window.__relayed.push({ host: target.host, port: target.port, isolation: target.isolation, keys: Object.keys(target).sort(), dialed })
  const socket = await window.orivonIntegration.net.connect({ host: dialed.host, port: dialed.port })
  return { readable: socket.readable, writable: socket.writable }
})
`

const INDEX = `<!doctype html>
<meta charset="utf-8">
<title>Named relay tunnel</title>
<script src="/probe.js"></script>
<script src="/names.js"></script>
<script src="/relay.js"></script>
`

/**
 * @param {{ names: Record<string, { host: string, port: number }>, version?: string }} options `names` maps a host, as the browser
 *   asks for it, to the address the tunnel dials instead, whatever port was asked.
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function namedRelayTunnelSiteFiles ({ names, version = '1.0.0' }) {
  const base = relayTunnelSiteFiles({ version, connect: Object.values(names).map(({ host, port }) => `${host}:${String(port)}`) })
  const manifest = JSON.parse(base['.well-known/orivon.json'])
  const files = { ...base, 'index.html': INDEX, 'relay.js': RELAY, 'names.js': `window.__names = ${JSON.stringify(names)}\n` }
  delete files['.well-known/orivon.json']
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      ...manifest,
      id: 'named-relay.tunnel.example',
      name: 'Named relay tunnel site',
      assets: Object.keys(files).filter((path) => path !== 'index.html')
    })
  }
}
