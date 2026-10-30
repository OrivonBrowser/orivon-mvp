// The files of a site that offers two data sources for Arweave records, each a page: one that answers truthfully and one that says it
// loaded another site's content. `store` is the address of the store both read from, written into their configuration.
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
 * @param {{ store: string, version?: string }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function arwSourceSiteFiles ({ store, version = '1.0.0' }) {
  const files = {
    ...Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')])),
    'config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store })}\n`,
    'liar-config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store, lie: true })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'arw.source.example',
      name: 'Arweave source site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'data-gathering', id: 'arw-liar', name: 'Arweave liar', records: ['arw'], entry: 'liar.html' },
        { type: 'data-gathering', id: 'arw-source', name: 'Arweave example', records: ['arw'], entry: 'index.html' }
      ]
    })
  }
}
