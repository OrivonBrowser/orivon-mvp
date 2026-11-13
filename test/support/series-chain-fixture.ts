// A JSON-RPC endpoint with a small Ethereum chain on loopback whose state a spec scripts, for the specs that send transactions one
// after another and need the chain to answer as a node does at each step: a nonce per sender, a block that rises with each mined
// transaction, receipts with a status, calls whose answer changes when a step is mined, a transaction held out of every block, and
// a foreign transaction that takes a nonce. Every other method is `eth-rpc-fixture.ts`'s table. It has no contracts: a call answers
// what a spec put in its table, and a transaction changes the table only through `onMined`.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { keccak256, parseTransaction, recoverTransactionAddress, stringToHex, toHex } from 'viem'
import type { Hex } from 'viem'
import { ethRpcHandler, freshFeeds, HEAD, NONCE } from './eth-rpc-fixture.js'
import type { Reply, RpcCall } from './eth-rpc-fixture.js'

/** A transaction a send carried and the node took. Addresses and hex are lower case. */
export interface SentTransaction {
  readonly raw: string
  readonly hash: string
  /** The address the signature recovers to. */
  readonly from: string
  readonly nonce: number
  readonly to: string
  readonly data: string
  readonly value: bigint
  readonly chainId: number
  readonly gas: bigint
  readonly maxFeePerGas: bigint
  readonly maxPriorityFeePerGas: bigint
  /** The head when the node took it. */
  readonly headWhenSent: number
}

export interface MinedTransaction {
  readonly tx: SentTransaction
  readonly block: number
  /** 0 for a transaction whose data a spec marked in `reverts`. */
  readonly status: 0 | 1
  readonly gasUsed: bigint
  readonly effectiveGasPrice: bigint
  /** True for one `takeNonce` made, which no send carried (its `tx.raw` is empty). */
  readonly foreign: boolean
}

/** What a call answers: its bytes, or a revert with its data. */
export type CallAnswer = string | { readonly revert: string }

export interface SeriesChainOptions {
  /** The chain the node answers for and the only one it takes a transaction for. Default 1. */
  readonly chainId?: number
  /** The count of an address that has sent nothing: the fixed chain's. Default 5. */
  readonly firstNonce?: number
  /** The head before any transaction. Default the fixed chain's. */
  readonly startBlock?: number
  /** The price a block charges, never above a transaction's cap. Default 1 gwei. */
  readonly gasPrice?: bigint
  /** The gas a mined transaction uses. Default 21000 and 16 for each byte of data, never above its limit. */
  readonly gasUsed?: (tx: SentTransaction) => bigint
  /** Answers a call before the chain does; undefined leaves the call to the chain. */
  readonly handle?: (call: RpcCall) => Reply | undefined
}

export interface RunningSeriesChain {
  /** The endpoint `ORIVON_TEST_ETH_RPC` names. */
  readonly url: string
  readonly calls: RpcCall[]
  /** Every transaction the node took, in order, mined or not, including one a later send replaced. */
  readonly sent: SentTransaction[]
  /** How many times each raw transaction reached `eth_sendRawTransaction`, taken or refused. */
  readonly sendCounts: Map<string, number>
  /** Every transaction in a block, in order. */
  readonly mined: MinedTransaction[]
  /** The data whose transactions mine with status 0, compared without regard to the case of its digits. */
  readonly reverts: Set<string>
  /** The transactions taken and not yet in a block, in the order they were taken. */
  readonly pending: SentTransaction[]
  readonly head: number
  /**
   * Set, a transaction taken from now on is kept out of every block until `release`; a function holds only the transactions it
   * says yes to. Setting it to false does not release what is held.
   */
  hold: boolean | ((tx: SentTransaction) => boolean)
  /** Puts held transactions into blocks: all, or the first `count` taken. What is behind a nonce that is not in a block waits. */
  release: (count?: number) => MinedTransaction[]
  /** Mines a transaction the wallet did not send at `nonce`, which must be the sender's next one; what was held there is dropped. */
  takeNonce: (nonce: number, from?: string) => MinedTransaction
  /** What `to` answers to a call with `data` from the head's block on, whoever calls. */
  setCall: (to: string, data: string, answer: CallAnswer) => void
  /** Runs `effect` after a transaction with `data` is mined and did not revert, in the block it is in. */
  onMined: (data: string, effect: (tx: SentTransaction) => void) => void
  /** The count of an address in the head's block. */
  nonceOf: (address: string) => number
  close: () => Promise<void>
}

interface Pooled { readonly tx: SentTransaction, held: boolean }
interface Account { next: number, readonly pool: Map<number, Pooled> }

const NO_HEADER: Reply = { error: { code: -32000, message: 'header not found' } }
const FOREIGN_TO = '0x00000000000000000000000000000000000000f0'
const BASE_TIMESTAMP = 0x65000000
const SECONDS_PER_BLOCK = 12
const TYPES: Readonly<Record<string, string>> = { legacy: '0x0', eip2930: '0x1', eip1559: '0x2', eip4844: '0x3', eip7702: '0x4' }
const refuse = (message: string): Reply => ({ error: { code: -32000, message } })
const hex = (value: number | bigint): string => toHex(value)
const blockHash = (number: number): string => keccak256(toHex(number, { size: 32 }))

export async function startSeriesChain (options: SeriesChainOptions = {}): Promise<RunningSeriesChain> {
  const chainId = options.chainId ?? 1
  const firstNonce = options.firstNonce ?? Number(NONCE)
  const gasPrice = options.gasPrice ?? 1_000_000_000n
  const gasUsedOf = options.gasUsed ?? ((tx: SentTransaction): bigint => {
    const intrinsic = 21_000n + 16n * BigInt((tx.data.length - 2) / 2)
    return intrinsic < tx.gas ? intrinsic : tx.gas
  })
  const calls: RpcCall[] = []
  const sent: SentTransaction[] = []
  const sendCounts = new Map<string, number>()
  const mined: MinedTransaction[] = []
  const reverts = new Set<string>()
  const receipts = new Map<string, MinedTransaction>()
  const blocks = new Map<string, number>()
  const accounts = new Map<string, Account>()
  const table = new Map<string, Array<{ block: number, answer: CallAnswer }>>()
  const effects = new Map<string, Array<(tx: SentTransaction) => void>>()
  const state: { head: number, last: string | undefined, hold: boolean | ((tx: SentTransaction) => boolean) } = { head: options.startBlock ?? Number(HEAD), last: undefined, hold: false }
  const feeds = freshFeeds()
  blocks.set(blockHash(state.head), state.head)

  const accountOf = (address: string): Account => {
    const key = address.toLowerCase()
    let found = accounts.get(key)
    if (found === undefined) {
      found = { next: firstNonce, pool: new Map() }
      accounts.set(key, found)
    }
    return found
  }
  const callKey = (to: string | undefined, data: string | undefined): string => `${(to ?? '').toLowerCase()}:${(data ?? '0x').toLowerCase()}`
  const holds = (tx: SentTransaction): boolean => typeof state.hold === 'function' ? state.hold(tx) : state.hold
  const pooledHashes = (): Set<string> => new Set([...accounts.values()].flatMap((account) => [...account.pool.values()].map((entry) => entry.tx.hash)))

  /** The block a tag or a quantity names, or undefined for one after the head. A tag the chain has no state for is the head. */
  function blockAt (tag: unknown): number | undefined {
    if (tag === 'earliest') return 0
    if (typeof tag === 'string' && /^0x[0-9a-f]+$/i.test(tag)) {
      const number = BigInt(tag)
      return number <= BigInt(state.head) ? Number(number) : undefined
    }
    return state.head
  }

  function put (tx: SentTransaction, foreign: boolean, status: 0 | 1): MinedTransaction {
    state.head += 1
    blocks.set(blockHash(state.head), state.head)
    const effectiveGasPrice = gasPrice < tx.maxFeePerGas ? gasPrice : tx.maxFeePerGas
    const entry: MinedTransaction = { tx, block: state.head, status, gasUsed: foreign ? 21_000n : gasUsedOf(tx), effectiveGasPrice, foreign }
    mined.push(entry)
    receipts.set(tx.hash, entry)
    accountOf(tx.from).next += 1
    return entry
  }

  function mine (tx: SentTransaction): MinedTransaction {
    accountOf(tx.from).pool.delete(tx.nonce)
    const data = tx.data.toLowerCase()
    const reverted = [...reverts].some((marked) => marked.toLowerCase() === data)
    const entry = put(tx, false, reverted ? 0 : 1)
    if (!reverted) for (const effect of effects.get(data) ?? []) effect(tx)
    return entry
  }

  /** Every transaction that is next in its sender's order and not held goes into a block of its own. */
  function mineReady (): void {
    for (const account of accounts.values()) {
      for (let next = account.pool.get(account.next); next !== undefined && !next.held; next = account.pool.get(account.next)) mine(next.tx)
    }
  }

  async function read (raw: Hex): Promise<SentTransaction> {
    const parsed = parseTransaction(raw)
    const from = await recoverTransactionAddress({ serializedTransaction: raw as `0x02${string}` })
    const maxFeePerGas = (parsed as { maxFeePerGas?: bigint }).maxFeePerGas ?? (parsed as { gasPrice?: bigint }).gasPrice ?? 0n
    return {
      raw,
      hash: keccak256(raw),
      from: from.toLowerCase(),
      nonce: parsed.nonce ?? 0,
      to: (parsed.to ?? '').toLowerCase(),
      data: (parsed.data ?? '0x').toLowerCase(),
      value: parsed.value ?? 0n,
      chainId: parsed.chainId ?? chainId,
      gas: parsed.gas ?? 0n,
      maxFeePerGas,
      maxPriorityFeePerGas: (parsed as { maxPriorityFeePerGas?: bigint }).maxPriorityFeePerGas ?? maxFeePerGas,
      headWhenSent: state.head
    }
  }

  /** A node replaces a pooled transaction only for one whose fee cap and tip are both a tenth higher. */
  const outbids = (old: SentTransaction, next: SentTransaction): boolean =>
    next.maxFeePerGas * 100n >= old.maxFeePerGas * 110n && next.maxPriorityFeePerGas * 100n >= old.maxPriorityFeePerGas * 110n

  async function take (raw: string): Promise<Reply> {
    sendCounts.set(raw, (sendCounts.get(raw) ?? 0) + 1)
    let tx: SentTransaction
    try {
      tx = await read(raw as Hex)
    } catch {
      return refuse('invalid transaction')
    }
    if (tx.chainId !== chainId) return refuse(`invalid chain id for signer: have ${String(tx.chainId)} want ${String(chainId)}`)
    const account = accountOf(tx.from)
    state.last = tx.from
    if (tx.nonce < account.next) return refuse(`nonce too low: next nonce ${String(account.next)}, tx nonce ${String(tx.nonce)}`)
    const same = account.pool.get(tx.nonce)
    if (same?.tx.hash === tx.hash) return refuse('already known')
    if (same !== undefined && !outbids(same.tx, tx)) return refuse('replacement transaction underpriced')
    sent.push(tx)
    account.pool.set(tx.nonce, { tx, held: holds(tx) })
    mineReady()
    return { result: tx.hash }
  }

  function txObject (tx: SentTransaction, at: MinedTransaction | undefined): Record<string, unknown> {
    return {
      hash: tx.hash,
      nonce: hex(tx.nonce),
      blockHash: at === undefined ? null : blockHash(at.block),
      blockNumber: at === undefined ? null : hex(at.block),
      transactionIndex: at === undefined ? null : '0x0',
      from: tx.from,
      to: tx.to,
      value: hex(tx.value),
      gas: hex(tx.gas),
      gasPrice: hex(at?.effectiveGasPrice ?? tx.maxFeePerGas),
      maxFeePerGas: hex(tx.maxFeePerGas),
      maxPriorityFeePerGas: hex(tx.maxPriorityFeePerGas),
      input: tx.data,
      chainId: hex(tx.chainId),
      type: TYPES[tx.raw === '' ? 'eip1559' : parseTransaction(tx.raw as Hex).type ?? 'legacy'] ?? '0x2'
    }
  }

  function receiptObject (found: MinedTransaction): Record<string, unknown> {
    return {
      transactionHash: found.tx.hash,
      transactionIndex: '0x0',
      blockHash: blockHash(found.block),
      blockNumber: hex(found.block),
      from: found.tx.from,
      to: found.tx.to,
      cumulativeGasUsed: hex(found.gasUsed),
      gasUsed: hex(found.gasUsed),
      effectiveGasPrice: hex(found.effectiveGasPrice),
      status: found.status === 1 ? '0x1' : '0x0',
      contractAddress: null,
      logs: [],
      type: '0x2'
    }
  }

  function blockObject (number: number): Record<string, unknown> {
    const inside = mined.filter((each) => each.block === number)
    return {
      number: hex(number),
      hash: blockHash(number),
      parentHash: number === 0 ? `0x${'00'.repeat(32)}` : blockHash(number - 1),
      gasLimit: '0x1c9c380',
      gasUsed: hex(inside.reduce((sum, each) => sum + each.gasUsed, 0n)),
      miner: FOREIGN_TO,
      timestamp: hex(BASE_TIMESTAMP + number * SECONDS_PER_BLOCK),
      transactions: inside.map((each) => each.tx.hash)
    }
  }

  function countOf (address: string, tag: unknown): Reply {
    const account = accountOf(address)
    state.last = address.toLowerCase()
    if (tag === 'pending') {
      let next = account.next
      while (account.pool.has(next)) next += 1
      return { result: hex(next) }
    }
    const at = blockAt(tag)
    if (at === undefined) return NO_HEADER
    if (at === state.head) return { result: hex(account.next) }
    return { result: hex(firstNonce + mined.filter((each) => each.tx.from === address.toLowerCase() && each.block <= at).length) }
  }

  function callOf (call: RpcCall): Reply {
    const at = blockAt(call.params[1])
    if (at === undefined) return NO_HEADER
    const tx = call.params[0] as { to?: string, data?: string, input?: string }
    const history = table.get(callKey(tx.to, tx.data ?? tx.input))
    let found: CallAnswer | undefined
    for (const entry of history ?? []) if (entry.block <= at) found = entry.answer
    if (found === undefined) return ethRpcHandler(call, 'https://gateway.example', feeds)
    return typeof found === 'string' ? { result: found } : { error: { code: 3, message: 'execution reverted', data: found.revert } }
  }

  async function answer (call: RpcCall): Promise<Reply> {
    const given = options.handle?.(call)
    if (given !== undefined) return given
    const { method, params } = call
    switch (method) {
      case 'eth_chainId': return { result: hex(chainId) }
      case 'eth_blockNumber': return { result: hex(state.head) }
      case 'eth_getTransactionCount': return countOf(String(params[0]), params[1])
      case 'eth_call': return callOf(call)
      case 'eth_sendRawTransaction': return await take(String(params[0]))
      case 'eth_getTransactionReceipt': {
        const found = receipts.get(String(params[0]))
        return { result: found === undefined ? null : receiptObject(found) }
      }
      case 'eth_getTransactionByHash': {
        const hash = String(params[0])
        const found = receipts.get(hash)
        if (found !== undefined) return { result: txObject(found.tx, found) }
        const waiting = pooledHashes().has(hash) ? sent.find((tx) => tx.hash === hash) : undefined
        return { result: waiting === undefined ? null : txObject(waiting, undefined) }
      }
      case 'eth_getBlockByNumber': {
        const at = blockAt(params[0])
        return { result: at === undefined ? null : blockObject(at) }
      }
      case 'eth_getBlockByHash': {
        const at = blocks.get(String(params[0]))
        return { result: at === undefined ? null : blockObject(at) }
      }
      default: return ethRpcHandler(call, 'https://gateway.example', feeds)
    }
  }

  // One request at a time: a send recovers its sender before it changes any state, and another call must not see it half done.
  let queue: Promise<unknown> = Promise.resolve()
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      response.setHeader('content-type', 'application/json')
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { id: unknown, method: string, params?: unknown[] }
      const call = { method: body.method, params: body.params ?? [] }
      calls.push(call)
      queue = queue.then(async () => await answer(call)).then((reply) => { response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...reply })) }, (error: unknown) => {
        response.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code: -32603, message: String(error) } }))
      })
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`

  return {
    url,
    calls,
    sent,
    sendCounts,
    mined,
    reverts,
    get pending () {
      const waiting = pooledHashes()
      return sent.filter((tx) => waiting.has(tx.hash))
    },
    get head () { return state.head },
    get hold () { return state.hold },
    set hold (value) { state.hold = value },
    release (count = Infinity) {
      const before = mined.length
      let left = count
      for (const tx of sent) {
        const entry = accountOf(tx.from).pool.get(tx.nonce)
        if (left <= 0) break
        if (entry?.tx.hash !== tx.hash || !entry.held) continue
        entry.held = false
        left -= 1
      }
      mineReady()
      return mined.slice(before)
    },
    takeNonce (nonce, from = state.last) {
      if (from === undefined) throw new Error('takeNonce: no address has asked for its count or sent a transaction yet; pass `from`')
      const account = accountOf(from)
      if (nonce !== account.next) throw new Error(`takeNonce(${String(nonce)}): the next nonce of ${from} is ${String(account.next)}`)
      account.pool.delete(nonce)
      const tx: SentTransaction = {
        raw: '', hash: keccak256(stringToHex(`foreign:${from.toLowerCase()}:${String(nonce)}`)), from: from.toLowerCase(), nonce, to: FOREIGN_TO, data: '0x', value: 0n,
        chainId, gas: 21_000n, maxFeePerGas: gasPrice, maxPriorityFeePerGas: 0n, headWhenSent: state.head
      }
      const entry = put(tx, true, 1)
      mineReady()
      return entry
    },
    setCall (to, data, outcome) {
      const key = callKey(to, data)
      table.set(key, [...table.get(key) ?? [], { block: state.head, answer: outcome }])
    },
    onMined (data, effect) {
      const key = data.toLowerCase()
      effects.set(key, [...effects.get(key) ?? [], effect])
    },
    nonceOf: (address) => accountOf(address).next,
    close: async () => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  }
}
