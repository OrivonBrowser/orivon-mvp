// The files of a site that offers one data source for Arweave records, a page that reports its progress while it mounts. `store` is the
// address of the store it reads from and `gate` the address whose answer it waits for, both written into its configuration.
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
 * @param {{ store: string, gate: string, version?: string }} options
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function progressSourceSiteFiles ({ store, gate, version = '1.0.0' }) {
  const files = {
    ...Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')])),
    'config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store, gate })}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'progress.source.example',
      name: 'Chunk reporter site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'data-gathering', id: 'progress-source', name: 'Chunk reporter', records: ['arw'], entry: 'index.html' }
      ]
    })
  }
}
