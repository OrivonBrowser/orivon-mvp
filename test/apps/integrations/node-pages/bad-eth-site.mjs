// The files of a site that offers one page-hosted network node that fails the tests of its code: it answers where the standard has it
// refuse. A spec installs it to see the install turn it away and leave nothing behind.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./bad-eth/', import.meta.url))

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function badEthNodePageFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/**
 * The files of a site that offers the page as a network node for the read group of the Ethereum code.
 * @returns {Record<string, string>} path -> content
 */
export function badEthNodePageSiteFiles ({ version = '1.0.0' } = {}) {
  const files = badEthNodePageFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'bad.eth.node.example',
      name: 'Bad node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'network-node', id: 'node', name: 'Chain node', codes: ['ETH_NET_0_1_READONLY'], entry: 'index.html' }]
    })
  }
}
