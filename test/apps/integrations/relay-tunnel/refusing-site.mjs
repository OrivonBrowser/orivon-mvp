// The files of a site that offers one tunnel integration that fails in the ways a developer's tunnel does (refusing/relay.js). Read from refusing/ as the bundle an integration host serves. The loopback ports it connects to for a host with no failure of its own are the ones its declaration names as `tcp.connect` patterns; the addresses it is refused (`lan`, `self`) are never named.
import { fileURLToPath } from 'node:url'
import { connectCapabilities, siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./refusing/', import.meta.url))

/**
 * @param {{ version?: string, connect?: string[] }} [options] `connect`: the loopback addresses (`127.0.0.1:<port>`) the tunnel may dial, each declared as a `tcp.connect` pattern; none declares the discard port, which it never dials: a tunnel's host is given `provideTunnel` only when its declaration declares a network kind
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function refusingRelayTunnelSiteFiles ({ version = '1.0.0', connect = ['127.0.0.1:9'] } = {}) {
  const files = siteFiles(ROOT)
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'refusing.relay.tunnel.example',
      name: 'Refusing relay tunnel site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'tunnel', id: 'relay', name: 'Refusing relay', kinds: ['tcp'], entry: 'index.html', ...(connect.length === 0 ? {} : { capabilities: connectCapabilities(...connect) }) }]
    })
  }
}
