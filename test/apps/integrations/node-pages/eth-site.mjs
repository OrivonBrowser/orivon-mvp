// The files of a site that offers one page-hosted network node: an Ethereum read node answering from a static chain map. The page
// is the node, and the addresses that make it hold a call open, ask the browser for another code or refuse are named in eth/node.js.
// A spec that has the node answer `call` hands the table of calls it answers (eth/table.js says its shape).
import { fileURLToPath } from 'node:url'
import { siteFiles } from '../site-files.mjs'

const ROOT = fileURLToPath(new URL('./eth/', import.meta.url))

/** The addresses eth/node.js treats specially, for a spec to ask about. */
export const NODE_ADDRESSES = Object.freeze({
  known: '0x00000000000000000000000000000000000000a1',
  slow: '0x00000000000000000000000000000000000000f1',
  nested: '0x00000000000000000000000000000000000000f2',
  context: '0x00000000000000000000000000000000000000f3',
  refuse: '0x00000000000000000000000000000000000000f4',
  nestedSlow: '0x00000000000000000000000000000000000000f5',
  own: '0x00000000000000000000000000000000000000f6',
  decline: '0x00000000000000000000000000000000000000f7',
  /** The node asks the browser for the balance of `known`, with proof asked as `with`, as `only`, or not asked. */
  askWith: '0x00000000000000000000000000000000000000f8',
  askOnly: '0x00000000000000000000000000000000000000f9',
  askPlain: '0x00000000000000000000000000000000000000fa',
  /** The node fails the reading with `unavailable` in the text of the site's `sentence` option, or in a text of the page's own. */
  saySentence: '0x00000000000000000000000000000000000000fb',
  sayOther: '0x00000000000000000000000000000000000000fc',
  /** The node says what it is doing while it answers, in the line `is syncing with the Ethereum network`. */
  sayProgress: '0x00000000000000000000000000000000000000fd',
  /** The node asks the browser for a transaction of old history, with proof asked as `with` or as `only`, or not asked. */
  askHistoryWith: '0x00000000000000000000000000000000000000fe',
  askHistoryOnly: '0x00000000000000000000000000000000000000ff',
  askHistoryPlain: '0x00000000000000000000000000000000000000e0',
  /** The node declines the reading with words for the asker beside its reason, or reaches a limit it keeps with words for the asker. */
  refuseSaying: '0x00000000000000000000000000000000000000e1',
  limitSaying: '0x00000000000000000000000000000000000000e2',
  /** The Worker that holds this node spins, reaches what it is not handed, and names what is left of its realm. */
  spin: '0x00000000000000000000000000000000000000e3',
  reach: '0x00000000000000000000000000000000000000e4',
  left: '0x00000000000000000000000000000000000000e5'
})

/** The accounts eth/node.js holds a balance for that a spec reads as the right one (`held`) and in a form the standard does not allow, and the balance each answers with: the same addresses and forms as gnosis-site.mjs. */
export const ETH_NODE_ACCOUNTS = Object.freeze({
  held: { address: '0x00000000000000000000000000000000000000a1', balance: '0x2a' },
  decimal: { address: '0x00000000000000000000000000000000000000d1', balance: '1000000000000000000' },
  leadingZero: { address: '0x00000000000000000000000000000000000000d2', balance: '0x0de0b6b3a7640000' },
  empty: { address: '0x00000000000000000000000000000000000000d3', balance: '0x' }
})

/** What the node tells the asker when it declines, reaches a limit or fails a write (a site built with `broadcasts`: the second byte of the transaction picks which). */
export const NODE_REFUSAL_WORDS = 'the explorer rejected the transaction'
export const NODE_LIMIT_WORDS = 'this address was read too often'
export const NODE_WRITE_WORDS = 'the explorer takes no transactions now'
export const NODE_UNSENT_WORDS = 'the explorer was not reached: nothing was sent'
/** Transactions a site built with `broadcasts` fails with words: as a failure, as a decline, as a limit, one it declines with no words for the asker, and one it says sent and kept nothing. */
export const NODE_TRANSACTIONS = Object.freeze({ fails: [2, 1], declines: [2, 2], limits: [2, 3], declinesBare: [2, 4], sentNothing: [2, 5] })

/** The words the node says while it answers `sayProgress`, and the hash of the transaction `askHistoryWith`, `askHistoryOnly` and `askHistoryPlain` read. */
export const NODE_PROGRESS_LINE = 'is syncing with the Ethereum network'
export const HISTORY_HASH = `0x${'ab'.repeat(32)}`

/**
 * @param {{ table?: { head: number, gateways: string[], calls: Record<string, unknown>, codes?: Record<string, string> }, proves?: boolean, sentence?: string, declaresWhole?: boolean, broadcasts?: boolean, forward?: string }} [options] `forward`: the JSON-RPC address the page asks for its chain id, the newest block, a call and the code at an address, over the connection its host opens, instead of answering those from its map; `table`: the calls the node answers, replacing the empty one; `proves`: the node says its balances are proven; `sentence`: the text its `saySentence` reading fails with; `declaresWhole`: the page provides `ETH_NET_0_1` and gives its read group only; `broadcasts`: it also gives `sendRawTransaction`, which fails a transaction in the words of `NODE_WRITE_WORDS`, declines it or reaches a limit, by the second byte of the transaction (`NODE_TRANSACTIONS`)
 * @returns {Record<string, string>} path (no leading slash) -> content
 */
export function ethNodePageFiles ({ table, proves = false, sentence, declaresWhole = false, broadcasts = false, forward } = {}) {
  const files = siteFiles(ROOT)
  const tabled = table === undefined ? files : { ...files, 'table.js': `window.callTable = ${JSON.stringify(table)}\n` }
  const worded = sentence === undefined ? tabled : { ...tabled, 'table.js': `${tabled['table.js'] ?? ''}window.sentence = ${JSON.stringify(sentence)}\n` }
  const proving = proves ? { ...worded, 'table.js': `${worded['table.js'] ?? ''}window.proves = true\n` } : worded
  const whole = declaresWhole ? { ...proving, 'table.js': `${proving['table.js'] ?? ''}window.declaresWhole = true\n` } : proving
  const writing = broadcasts ? { ...whole, 'table.js': `${whole['table.js'] ?? ''}window.broadcasts = true\n` } : whole
  return forward === undefined ? writing : { ...writing, 'table.js': `${writing['table.js'] ?? ''}window.forwardChain = ${JSON.stringify(forward)}\n` }
}

/**
 * The files of a site that offers the page as a network node that also reads the Web3 Score, so a call it answers can ask for another.
 * @param {{ appId?: string, version?: string, capabilities?: Record<string, unknown>, uses?: Array<{ code: string, why: string }>, table?: { head: number, gateways: string[], calls: Record<string, unknown>, codes?: Record<string, string> }, proves?: boolean, sentence?: string, declaresWhole?: boolean, broadcasts?: boolean, forward?: string }} [options] `appId`: the package name the manifest declares, which two nodes added to one browser do not share; `capabilities`: the node's own `capabilities` (a node that declares no socket opens no connection of its own, so what its host leaves by is not looked at for a call); `table`: the calls the node answers, replacing the empty one; `proves`, `sentence` and `declaresWhole` as for `ethNodePageFiles` (the manifest then declares `ETH_NET_0_1`, both its groups, in place of its read-only profile)
 * @returns {Record<string, string>} path -> content
 */
export function ethNodePageSiteFiles ({ appId = 'eth.node.example', version = '1.0.0', capabilities = undefined, uses = [{ code: 'WEB3_SCORE_0_1', why: 'To rate the sites a name it reads points at.' }], table, proves, sentence, declaresWhole = false, broadcasts = false, forward } = {}) {
  const files = ethNodePageFiles({ table, proves, sentence, declaresWhole, broadcasts, ...(forward === undefined ? {} : { forward }) })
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
      integrations: [{ type: 'network-node', id: 'node', name: 'Chain node', codes: [declaresWhole ? 'ETH_NET_0_1' : 'ETH_NET_0_1_READONLY'], entry: 'index.html', ...(capabilities === undefined ? {} : { capabilities }), ...(uses.length === 0 ? {} : { uses }) }]
    })
  }
}
