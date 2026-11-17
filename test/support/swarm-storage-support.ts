// What the specs of storage on Swarm share: a stand-in for the Swarm node's API (its quote, its purchase and its list of batches, each scripted by
// the spec), a stand-in for the chain the wallet is read from, the signed transactions a node would send, and a launch of the shell with both
// named to the test build. The node's wallet is the address of a key the suite holds, so a transaction it signs is the node's own.
import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { launchShell } from './qa-helpers.js'
import { openPackagePage } from './package-gui-support.js'
import { BATCH_ID, NODE_ADDRESS, OTHER_ADDRESS, OTHER_KEY, calls, eip1559Tx, legacyTx, toPostage, toToken } from '../../src/main/verifier/tests/node-transactions.test-helpers.js'

export { NODE_ADDRESS, OTHER_ADDRESS }

export const BATCH = BATCH_ID.slice(2)
/** The price of a chunk for a day, in PLUR: the quote multiplies it by the days. */
const PER_CHUNK_DAY = 340_000_000n
export const GAS_RESERVE = 15_000_000_000_000_000n

/** What the stand-in's quote asks per chunk for `days`, and what the whole plan of `depth` costs. */
export const perChunk = (days: number): bigint => PER_CHUNK_DAY * BigInt(days)
export const planCost = (days: number, depth: number): bigint => perChunk(days) << BigInt(depth)

export interface Listed {
  usable: boolean
  propagating: boolean
  exists: boolean
  depth: number
  utilization: number
  batchTTL: number
}

export interface StorageFixtures {
  readonly nodeOrigin: string
  readonly chainOrigin: string
  /** Every request the node's stand-in answered, as `METHOD path`. */
  readonly requests: string[]
  /** The balances the chain's stand-in reports. */
  readonly wallet: { xdai: bigint, xbzz: bigint }
  /** The batches the node lists. */
  readonly stamps: Listed[]
  /** Runs while the purchase request is open: the spec puts the node's transactions through the gate here. */
  onBuy: () => Promise<void>
  /** What the purchase request is answered with. */
  buyStatus: number
  /** Changes the quote the stand-in gives before it is sent: a node whose price is not the one its depth and amount come to. Honest by default. */
  reshapeQuote: (quote: Record<string, unknown>) => Record<string, unknown>
  readonly close: () => Promise<void>
}

const listen = async (server: Server): Promise<string> => {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
}

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

const send = (response: ServerResponse, status: number, body: unknown): void => { response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body)) }

const hex32 = (value: bigint): string => `0x${value.toString(16).padStart(64, '0')}`

export async function startFixtures (): Promise<StorageFixtures> {
  const wallet = { xdai: 0n, xbzz: 0n }
  const stamps: Listed[] = []
  const requests: string[] = []
  const fixtures = { requests, wallet, stamps, onBuy: async () => {}, buyStatus: 201, reshapeQuote: (quote: Record<string, unknown>) => quote } as { -readonly [K in keyof StorageFixtures]: StorageFixtures[K] }

  const node = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const method = request.method ?? 'GET'
      requests.push(`${method} ${url.pathname}${url.search}`)
      if (method === 'GET' && url.pathname === '/stamps') {
        send(response, 200, { stamps: stamps.map((stamp) => ({ batchID: BATCH, bucketDepth: 16, ...stamp })) })
      } else if (method === 'GET' && url.pathname === '/v0/storage/quote') {
        const depth = Number(url.searchParams.get('depth'))
        const days = Number(url.searchParams.get('days'))
        const amountPerChunk = PER_CHUNK_DAY * BigInt(days)
        const plan = amountPerChunk << BigInt(depth)
        const lacksBzz = wallet.xbzz < plan
        send(response, 200, fixtures.reshapeQuote({
          depth, days, amountPerChunk: amountPerChunk.toString(), planCostPlur: plan.toString(), settlementDepositPlur: '0', walletAddress: NODE_ADDRESS,
          walletBzzPlur: wallet.xbzz.toString(), walletXdaiWei: wallet.xdai.toString(), bzzToAcquirePlur: (lacksBzz ? plan - wallet.xbzz : 0n).toString(), swapInputWei: '0',
          gasReserveWei: GAS_RESERVE.toString(), xdaiRequiredWei: GAS_RESERVE.toString(), xdaiToSendWei: '0', sufficientFunds: !lacksBzz && wallet.xdai >= GAS_RESERVE
        }))
      } else if (method === 'POST' && url.pathname === '/v0/storage/buy') {
        await fixtures.onBuy()
        if (fixtures.buyStatus === 201) {
          stamps.splice(0, stamps.length, { usable: false, propagating: true, exists: true, depth: Number(url.searchParams.get('depth')), utilization: 0, batchTTL: 30 * 86_400 })
          send(response, 201, { batchId: BATCH })
        } else {
          send(response, fixtures.buyStatus, { error: 'a purchase is already running' })
        }
      } else {
        send(response, 404, { error: 'not found' })
      }
    })()
  })
  const chain = createServer((request, response) => {
    void (async () => {
      const call = JSON.parse(await readBody(request)) as { id: unknown, method: string }
      const result = call.method === 'eth_getBalance' ? `0x${wallet.xdai.toString(16)}` : call.method === 'eth_call' ? hex32(wallet.xbzz) : undefined
      send(response, 200, result === undefined ? { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: 'not served' } } : { jsonrpc: '2.0', id: call.id, result })
    })()
  })
  const nodeOrigin = await listen(node)
  const chainOrigin = await listen(chain)
  return Object.assign(fixtures, { nodeOrigin, chainOrigin, close: async () => { await Promise.all([node, chain].map(async (server) => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }))) } })
}

/** The shell as a test build whose Swarm storage is read from `fixtures`; the Swarm node itself is not started. */
export async function launchStorageShell (fixtures: StorageFixtures, scheme?: 'light' | 'dark'): Promise<{ app: ElectronApplication, chrome: Page }> {
  const env = {
    ORIVON_TEST_ETH_FIXTURES: '{}',
    ORIVON_TEST_SWARM_STORAGE: JSON.stringify({ node: fixtures.nodeOrigin, rpc: fixtures.chainOrigin, address: NODE_ADDRESS })
  }
  return await launchShell({ ...(scheme === undefined ? {} : { scheme }), env })
}

/** The Swarm storage section of the Swarm package page, drawn. */
export async function openStorage (app: ElectronApplication, chrome: Page): Promise<Page> {
  const page = await openPackagePage(app, chrome, 'orivon.swarm')
  await page.waitForSelector('#row-swarm-storage-wallet')
  return page
}

/** What a transaction of the node's is, signed by the node's key unless a key is given. */
export const transactions = {
  approval: async (amount: bigint, nonce = 0) => await legacyTx({ to: toToken, data: calls.approve(toPostage, amount), nonce }),
  creation: async (amountPerChunk: bigint, depth: number, nonce = 1) => await legacyTx({ data: calls.createBatch(NODE_ADDRESS, amountPerChunk, depth, 16, true), nonce }),
  /** A call of the postage contract the purchase did not ask for, as an EIP-1559 transaction. */
  priceChange: async () => await eip1559Tx({ data: calls.setPrice(1n) }),
  /** xBZZ sent to an address of someone else. */
  transfer: async (to: string, amount: bigint) => await legacyTx({ to: toToken, data: calls.transfer(to, amount) }),
  /** A call to a contract that is neither the token nor the postage contract. */
  elsewhere: async () => await legacyTx({ to: OTHER_ADDRESS, data: calls.transfer(OTHER_ADDRESS, 1n) }),
  /** An approval a key that is not the node's signed. */
  foreign: async (amount: bigint) => await legacyTx({ to: toToken, data: calls.approve(toPostage, amount), key: OTHER_KEY })
}

export const toHex = (raw: Uint8Array): string => Buffer.from(raw).toString('hex')

/** Puts a transaction through the gate the way the node's broadcast goes, and returns how that ended: `denied` when the gate refused it. */
export async function broadcast (app: ElectronApplication, raw: Uint8Array): Promise<{ ok: boolean, failure?: string }> {
  return await app.evaluate(async (_electron, rawHex) => {
    const hook = (globalThis as unknown as { __orivonDevEthFixtures?: { nodeBroadcast?: (hex: string) => Promise<{ ok: boolean, failure?: string }> } }).__orivonDevEthFixtures?.nodeBroadcast
    if (hook === undefined) throw new Error('this build has no way to send as the node: it is not a test build with the storage fixture')
    return await hook(rawHex)
  }, toHex(raw))
}
