// The files of a site that brings one integration of each of four types, so one install covers a journey across them: a network node (the
// Ethereum read node of eth-node-page), a data source (the Arweave source of arw-like-source), a Web3 Score provider published at an
// address, and a name resolver (the .fixturens resolver of fixturens-resolver). The pages are those fixtures' scripts under entries of this
// site; probe.js, the btc-node-page script that tells what a page was handed and what it stored, is loaded by the node, the source and the
// resolver, so a spec measures the three hosts with the same code.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ethNodePageFiles } from '../eth-node-page/site.mjs'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))
const SIBLINGS = fileURLToPath(new URL('../', import.meta.url))

/** The namespace the resolver claims. */
export const JOURNEY_NAMESPACE = '.fixturens'

/** The code the node answers. */
export const JOURNEY_NODE_CODE = 'ETH_NET_0_1_READONLY'

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

const sibling = (path) => readFileSync(join(SIBLINGS, path), 'utf8')

/**
 * @param {{ store: string, scoreAddress: string, names?: Record<string, { ownerDefault?: { type: string, value: string } | null, records?: Array<{ type: string, value: string }> }>, version?: string }} options
 *   `store`: where the data source reads from; `scoreAddress`: where the score provider is published; `names`: the resolver's table, by full name
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function journeySiteFiles ({ store, scoreAddress, names = {}, version = '1.0.0' }) {
  const { 'node.js': node, 'table.js': table } = ethNodePageFiles()
  const files = {
    ...Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')])),
    'node.js': node,
    'table.js': table,
    'source.js': sibling('arw-like-source/files/source.js'),
    'resolver.js': sibling('fixturens-resolver/files/resolver.js'),
    'probe.js': sibling('btc-node-page/files/probe.js'),
    'config.js': `window.SOURCE_CONFIG = ${JSON.stringify({ store })}\n`,
    'records.js': `window.fixtureRecords = ${JSON.stringify(names)}\n`
  }
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: 'journey.site.example',
      name: 'Journey site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [
        { type: 'network-node', id: 'node', name: 'Journey node', codes: [JOURNEY_NODE_CODE], entry: 'node.html' },
        { type: 'data-gathering', id: 'source', name: 'Journey source', records: ['arw'], entry: 'source.html' },
        { type: 'web3-score', id: 'score', name: 'Journey score', address: scoreAddress },
        { type: 'name-resolution', id: 'names', name: 'Journey names', namespaces: [JOURNEY_NAMESPACE], entry: 'names.html' }
      ]
    })
  }
}
