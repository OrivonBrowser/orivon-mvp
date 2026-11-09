// What the spec of a `.eth` name read through a node a person installed shares: the table of calls the node page answers for one
// name, and the readers of what the browser shows. The table is made by running the resolver against a node that records what it is
// asked, so the calldata in it is what the resolver sends and nothing is encoded here by hand.
import { decodeFunctionData, encodeErrorResult, encodeFunctionResult, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { CID } from 'multiformats/cid'
import type { ElectronApplication, Page } from 'playwright'
import { createEnsResolver, UNIVERSAL_RESOLVER } from '../../src/protocols/ens/resolver.js'
import type { CcipRequest, Eip1193Provider } from '../../src/protocols/ens/resolver.js'
import type { EthNetEntry } from '../../src/protocols/ens/eth-net-selection.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const universalResolverAbi = parseAbi([
  'function resolveWithGateways(bytes name, bytes data, string[] gateways) view returns (bytes result, address resolver)',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'
])
const profileAbi = parseAbi([
  'function contenthash(bytes32 node) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function multicall(bytes[] data) view returns (bytes[] results)'
])

const HEAD = 19_000_000
const RESOLVER_ADDRESS = '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63'
/** The lookup an ENSIP-21 resolver reverts with: the batch gateway, which a node reads the lookups of itself. */
const LOOKUP = encodeErrorResult({ abi: universalResolverAbi, errorName: 'OffchainLookup', args: [UNIVERSAL_RESOLVER, ['x-batch-gateway:true'], '0x1234', '0x12345678', '0x99'] })

export type CallEntry = { readonly data: Hex } | { readonly revert: Hex } | { readonly lookup: { readonly revert: Hex, readonly urls: readonly string[], readonly final: Hex } }
/** The table files/table.js of the node page describes. */
export interface CallTable { readonly head: number, readonly gateways: string[], readonly calls: Record<string, CallEntry> }

const wrap = (result: Hex): Hex => encodeFunctionResult({ abi: universalResolverAbi, functionName: 'resolveWithGateways', result: [result, RESOLVER_ADDRESS] })

/** The contenthash of an IPFS site, as a resolver holds it. */
export function ipfsContenthash (root: string): Hex {
  return toHex(new Uint8Array([0xe3, 0x01, ...CID.parse(root).toV1().bytes]))
}

/** What the name's resolver holds for one item: the contenthash, and no text record. */
function item (inner: Hex, contenthash: Hex): Hex {
  return decodeFunctionData({ abi: profileAbi, data: inner }).functionName === 'contenthash'
    ? encodeFunctionResult({ abi: profileAbi, functionName: 'contenthash', result: contenthash })
    : encodeFunctionResult({ abi: profileAbi, functionName: 'text', result: '' })
}

/** The answer to a call whose lookup was followed: one item, or every item of a multicall. */
function followed (inner: Hex, contenthash: Hex): Hex {
  const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
  return wrap(decoded.functionName === 'multicall'
    ? encodeFunctionResult({ abi: profileAbi, functionName: 'multicall', result: (decoded.args[0] as readonly Hex[]).map((each) => item(each, contenthash)) })
    : item(inner, contenthash))
}

const noCcip: CcipRequest = async () => { throw new Error('a node that follows lookups itself is never asked to fetch one') }

/**
 * The calls a node answers to read `name` whose contenthash is the IPFS site `root`, when the resolver of the name reads its records
 * offchain: the multicall of every record reverts with a lookup that names one fetch per record, and each record on its own does with
 * one. The addresses the lookups name are the gateway the node page can fetch from.
 */
export async function callTableFor (name: string, root: string): Promise<CallTable> {
  const contenthash = ipfsContenthash(root)
  const asked: Array<{ readonly data: Hex, readonly inner: Hex }> = []
  const recording: Eip1193Provider = {
    async request ({ method, params, ccipRead }) {
      if (method === 'eth_getBlockByNumber') return { number: toHex(HEAD) }
      const [transaction] = params as [{ data: Hex }]
      const inner = (decodeFunctionData({ abi: universalResolverAbi, data: transaction.data }).args as readonly [Hex, Hex, readonly string[]])[1]
      asked.push({ data: transaction.data, inner })
      if (ccipRead !== true) throw Object.assign(new Error('execution reverted'), { code: 3, data: LOOKUP })
      return followed(inner, contenthash)
    }
  }
  const entry: EthNetEntry = { id: 'n1', name: 'recording', proven: false, followsOffchain: true, provider: recording }
  await createEnsResolver({ ethNet: () => [entry], ccipRequest: noCcip }).resolve(name)

  const gateways: string[] = []
  const calls: Record<string, CallEntry> = {}
  for (const { data, inner } of asked) {
    const decoded = decodeFunctionData({ abi: profileAbi, data: inner })
    const lookups = decoded.functionName === 'multicall' ? (decoded.args[0] as readonly Hex[]).length : 1
    const urls = Array.from({ length: lookups }, (_, index) => `https://gateway.offchain.example/lookup/${String(gateways.length + index + 1)}.json`)
    gateways.push(...urls)
    calls[data] = { lookup: { revert: LOOKUP, urls, final: followed(inner, contenthash) } }
  }
  return { head: HEAD, gateways, calls }
}

const SITE_INFO = '/site-info/'
const findPopup = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes(SITE_INFO))

export interface NameLines { readonly text: string, readonly deliveryHeading: string }

/** Opens the Web3 Score page of the tab's site, reads what it says of how the name was reached, and closes it again. */
export async function readNameLines (app: ElectronApplication, chrome: Page): Promise<NameLines> {
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => findPopup(app) !== undefined, 8_000)) throw new Error('the Web3 Score popup did not open')
  const popup = findPopup(app) as Page
  if (!await waitFor(async () => (await popup.$$('.level-list')).length > 0, 8_000)) throw new Error('the Web3 Score page shows no level')
  const read = await popup.evaluate(() => ({
    text: document.body.innerText,
    deliveryHeading: document.querySelector('.delivery-list')?.previousElementSibling?.textContent ?? ''
  }))
  await chrome.click('#web3-score-btn')
  await waitFor(() => findPopup(app) === undefined, 5_000)
  await chrome.waitForTimeout(400)
  return read
}

/** The question about `name` loading what `node` says, once it is on screen. */
export async function nodeQuestion (app: ElectronApplication, name: string, node: string, timeoutMs = 30_000): Promise<Page | undefined> {
  const title = `${name} now loads what ${node} says`
  let found: Page | undefined
  await waitFor(async () => {
    for (const candidate of app.windows().filter((w) => w.url().includes('overlay=question') && !w.isClosed())) {
      try {
        if ((await candidate.locator('.q-title').textContent({ timeout: 1_000 })) === title) { found = candidate; return true }
      } catch {
        // A panel closing under the read is not the one.
      }
    }
    return false
  }, timeoutMs)
  return found
}

/**
 * The call a node answers to read `name`, whose records are onchain, with the IPFS site `root` as its contenthash: the one multicall of every
 * record, answered at once. A resolver told to follow no offchain lookup sends exactly this call and no other.
 */
export async function onchainCallsFor (name: string, root: string): Promise<Record<string, CallEntry>> {
  const contenthash = ipfsContenthash(root)
  const calls: Record<string, CallEntry> = {}
  const recording: Eip1193Provider = {
    async request ({ method, params }) {
      if (method === 'eth_getBlockByNumber') return { number: toHex(HEAD) }
      const [transaction] = params as [{ data: Hex }]
      const inner = (decodeFunctionData({ abi: universalResolverAbi, data: transaction.data }).args as readonly [Hex, Hex, readonly string[]])[1]
      const data = followed(inner, contenthash)
      calls[transaction.data] = { data }
      return data
    }
  }
  const entry: EthNetEntry = { id: 'n1', name: 'recording', proven: false, followsOffchain: true, provider: recording }
  await createEnsResolver({ ethNet: () => [entry], ccipRequest: noCcip }).resolve(name, undefined, undefined, { ccipRead: false })
  return calls
}
