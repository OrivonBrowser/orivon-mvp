// The files of a site that offers one page-hosted network node: a Gnosis Chain read node answering from a static map of one chain,
// three of whose accounts hold a balance in a form the standard does not allow. The accounts are named in gnosis/node.js.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./gnosis/', import.meta.url))

/** The accounts gnosis/node.js holds a balance for, and the balance each one answers with. */
export const GNOSIS_NODE_ACCOUNTS = Object.freeze({
  held: { address: '0x00000000000000000000000000000000000000a1', balance: '0xde0b6b3a7640000' },
  decimal: { address: '0x00000000000000000000000000000000000000d1', balance: '1000000000000000000' },
  leadingZero: { address: '0x00000000000000000000000000000000000000d2', balance: '0x0de0b6b3a7640000' },
  empty: { address: '0x00000000000000000000000000000000000000d3', balance: '0x' }
})

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/** @returns {Record<string, string>} path (no leading slash) -> content */
export function gnosisNodePageFiles () {
  return Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
}

/**
 * The files of a site that offers the page as a network node for the read group of the Gnosis code.
 * @returns {Record<string, string>} path -> content
 */
export function gnosisNodePageSiteFiles ({ version = '1.0.0' } = {}) {
  const files = gnosisNodePageFiles()
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'gnosis.node.example',
      name: 'Gnosis node',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'network-node', id: 'node', name: 'Gnosis node', codes: ['GNOSIS_NET_0_1_READONLY'], entry: 'index.html' }]
    })
  }
}
