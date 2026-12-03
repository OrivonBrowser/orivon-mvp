// The files of a site that offers one tunnel integration: a page that relays each stream the browser asks it to open through its own
// sockets (files/relay.js). Read from files/ as the bundle an integration host serves.
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/**
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function relayTunnelSiteFiles ({ version = '1.0.0' } = {}) {
  const files = siteFiles(ROOT)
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
      integrations: [{ type: 'tunnel', id: 'relay', name: 'Relay tunnel', kinds: ['tcp'], entry: 'index.html' }]
    })
  }
}
