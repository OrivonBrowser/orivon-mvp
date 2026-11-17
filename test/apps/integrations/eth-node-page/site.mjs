// The files of a site that offers one page-hosted network node: an Ethereum read node answering from a static chain map. The page
// is the node, and the addresses that make it hold a call open, ask the browser for another code or refuse are named in files/node.js.
// A spec that has the node answer `call` hands the table of calls it answers (files/table.js says its shape).
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('./files/', import.meta.url))

/** The addresses files/node.js treats specially, for a spec to ask about. */
export const NODE_ADDRESSES = Object.freeze({
  known: '0x00000000000000000000000000000000000000a1',
  slow: '0x00000000000000000000000000000000000000f1',
  nested: '0x00000000000000000000000000000000000000f2',
  context: '0x00000000000000000000000000000000000000f3',
  refuse: '0x00000000000000000000000000000000000000f4',
  nestedSlow: '0x00000000000000000000000000000000000000f5',
  own: '0x00000000000000000000000000000000000000f6'
})

function walk (directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

/**
 * @param {{ table?: { head: number, gateways: string[], calls: Record<string, unknown>, codes?: Record<string, string> } }} [options] `table`: the calls the node answers, replacing the empty one
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function ethNodePageFiles ({ table } = {}) {
  const files = Object.fromEntries(walk(ROOT).map((path) => [relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')]))
  return table === undefined ? files : { ...files, 'table.js': `window.callTable = ${JSON.stringify(table)}\n` }
}

/**
 * The files of a site that offers the page as a network node that also reads the Web3 Score, so a call it answers can ask for another.
 * @param {{ appId?: string, version?: string, uses?: Array<{ code: string, why: string }>, table?: { head: number, gateways: string[], calls: Record<string, unknown>, codes?: Record<string, string> } }} [options] `appId`: the package name the manifest declares, which two nodes added to one browser do not share; `table`: the calls the node answers, replacing the empty one
 * @returns {Record<string, string>} path -> content
 */
export function ethNodePageSiteFiles ({ appId = 'eth.node.example', version = '1.0.0', uses = [{ code: 'WEB3_SCORE_0_1', why: 'To rate the sites a name it reads points at.' }], table } = {}) {
  const files = ethNodePageFiles({ table })
  return {
    ...files,
    '.well-known/orivon.json': JSON.stringify({
      orivonApiVersion: 0,
      id: appId,
      name: 'Node site',
      version,
      entry: 'index.html',
      assets: Object.keys(files).filter((path) => path !== 'index.html'),
      capabilities: {},
      integrations: [{ type: 'network-node', id: 'node', name: 'Chain node', codes: ['ETH_NET_0_1_READONLY'], entry: 'index.html', ...(uses.length === 0 ? {} : { uses }) }]
    })
  }
}
