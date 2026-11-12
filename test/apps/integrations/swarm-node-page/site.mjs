// The files of a site that offers one page-hosted network node: a Swarm node answering the reads of SWARM_0_2 from a table of files, the text a
// reference and path name. A spec hands the table (files/table.js says its shape) and reads what the node was asked from `nodeState()`.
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
 * @param {{ files?: Record<string, string> }} [options] `files`: `<reference>/<path>` -> the text the node answers with
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function swarmNodePageFiles ({ files } = {}) {
  const held = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  return files === undefined ? held : { ...held, 'table.js': `window.fileTable = ${JSON.stringify({ files })}\n` }
}

/**
 * The files of a site that offers the page as a network node for SWARM_0_2.
 * @param {{ version?: string, files?: Record<string, string> }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function swarmNodePageSiteFiles ({ version = '1.0.0', files } = {}) {
  const held = swarmNodePageFiles({ files })
  return {
    ...held,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'swarm.node.example',
      name: 'Other Swarm node',
      version,
      entry: 'index.html',
      assets: Object.keys(held).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'network-node', id: 'node', name: 'Other Swarm node', codes: ['SWARM_0_2'], entry: 'index.html' }]
    })
  }
}
