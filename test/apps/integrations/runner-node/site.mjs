// The files of a site that offers one page-hosted network node with a runner: the node is index.html and node.js, the runner is
// runner.html, and the two speak on a BroadcastChannel in the session the node's host runs in.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** What files/node.js reports, for a spec to compare with what the runner draws. */
export const NODE_STATUS = Object.freeze({ percent: 39, blocks: '7,410,000 of 19,000,000 blocks', peers: '12', disk: '4.2 GB', limit: 'of 20.0 GB it may use' })

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function runnerNodeFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/**
 * The files of a site that offers the page as a network node whose declaration names `runner.html`, or no runner when `runner` is null.
 * @param {{ version?: string, runner?: string | null }} [options]
 * @returns {Record<string, string>} path -> content
 */
export function runnerNodeSiteFiles ({ version = '1.0.0', runner = 'runner.html' } = {}) {
  const files = runnerNodeFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'runner.node.example',
      name: 'Runner site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'network-node', id: 'node', name: 'Chain node', codes: ['ETH_NET_0_1_READONLY'], entry: 'index.html', ...(runner === null ? {} : { runner }) }]
    })
  }
}
