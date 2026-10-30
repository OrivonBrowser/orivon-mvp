// The files of a site that offers one tunnel integration: a page that relays each stream the browser asks it to open through its own
// sockets (files/relay.js). Read from files/ as the bundle an integration host serves.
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
 * @param {{ version?: string }} [options]
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function relayTunnelSiteFiles ({ version = '1.0.0' } = {}) {
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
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
