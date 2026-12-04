// ETH_NET_0_1 answered by Helios, the light client Orivon ships, through the verifier host's requests to Ethereum: the reads of the
// module and `sendRawTransaction`, which the host sends once to one execution server. Each function says which JSON-RPC method it
// asks and how the reply becomes what the module declares.

import { fail } from '../../../broker/errors.js'
import { notYetInABlock } from '../../../protocols/verifier-host/light-client/helios-errors.js'
import { sendRefusalOf } from '../../../protocols/verifier-host/light-client/send-refusal.js'
import type { EthNetwork, EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { HELIOS_NAME } from '../../integrations/builtins/network-nodes.js'
import { NOT_YET_WORDS, SEND_REFUSAL_WORDS, logRefusalWords } from '../page-words.js'
import type { CodeProvider } from '../standard-router.js'
import { failedWith, msLeft, routeOriginOf, servedForHost, type BuiltinEnvironment, type BuiltinVerifier } from './environment.js'
import { array, bytes, hexOf, integer, log, orNull, quantity, record, text, transactionHash, transactionParam } from './eth-values.js'
import { countedLogRead } from './log-reads.js'

export const ETH_NET_PROVIDER_ID = 'builtin-ethereum'

/** The functions the light client cannot prove for history older than it follows, which the execution servers answer to a caller that asked for proof, marked unproven. */
const UNPROVEN_HISTORY: ReadonlySet<string> = new Set(['getLogs', 'getTransaction'])

type Args = readonly unknown[]

/** How a function of the module is asked of the host and how its reply becomes what the module declares; Gnosis Chain's module (`gnosis-net.ts`) declares a subset of the same functions. */
export interface EthFunction {
  readonly request: (args: Args) => { readonly method: string, readonly params: readonly unknown[], readonly ccipRead?: false }
  readonly answer: (result: unknown) => unknown
}

const latest = (block: unknown): unknown => block ?? 'latest'
const asIs = (result: unknown): unknown => text(result)
const BLOCK_HASH = /^0x[0-9a-f]{64}$/i

export const NET_FUNCTIONS: Readonly<Record<string, EthFunction>> = {
  chainId: { request: () => ({ method: 'eth_chainId', params: [] }), answer: integer },
  blockNumber: { request: () => ({ method: 'eth_blockNumber', params: [] }), answer: integer },
  getBalance: { request: ([address, block]) => ({ method: 'eth_getBalance', params: [address, latest(block)] }), answer: asIs },
  getTransactionCount: { request: ([address, block]) => ({ method: 'eth_getTransactionCount', params: [address, latest(block)] }), answer: integer },
  getCode: { request: ([address, block]) => ({ method: 'eth_getCode', params: [address, latest(block)] }), answer: bytes },
  getStorageAt: { request: ([address, slot, block]) => ({ method: 'eth_getStorageAt', params: [address, slot, latest(block)] }), answer: bytes },
  call: {
    request: ([transaction, block, options]) => ({
      method: 'eth_call',
      params: [transactionParam(transaction), latest(block)],
      ...((options as { ccipRead?: boolean } | undefined)?.ccipRead === false && { ccipRead: false as const })
    }),
    answer: (result) => ({ data: bytes(result), revert: null, offchainLookup: null })
  },
  estimateGas: { request: ([transaction, block]) => ({ method: 'eth_estimateGas', params: [transactionParam(transaction), latest(block)] }), answer: integer },
  gasPrice: { request: () => ({ method: 'eth_gasPrice', params: [] }), answer: asIs },
  maxPriorityFeePerGas: { request: () => ({ method: 'eth_maxPriorityFeePerGas', params: [] }), answer: asIs },
  feeHistory: {
    request: ([count, newest, percentiles]) => ({ method: 'eth_feeHistory', params: [quantity(count as number), newest, ...(percentiles === undefined ? [] : [percentiles])] }),
    answer: (result) => {
      const history = record(result)
      return {
        oldestBlock: integer(history['oldestBlock']),
        baseFeePerGas: array(history['baseFeePerGas'], text),
        gasUsedRatio: array(history['gasUsedRatio'], (ratio) => typeof ratio === 'number' ? ratio : integer(ratio)),
        reward: orNull(history['reward'], (rows) => array(rows, (row) => array(row, text)))
      }
    }
  },
  getBlock: {
    request: ([block]) => typeof block === 'string' && BLOCK_HASH.test(block) ? { method: 'eth_getBlockByHash', params: [block, false] } : { method: 'eth_getBlockByNumber', params: [block, false] },
    answer: (result) => orNull(result, (found) => {
      const block = record(found)
      return {
        number: integer(block['number']),
        hash: text(block['hash']),
        parentHash: text(block['parentHash']),
        timestamp: integer(block['timestamp']),
        gasLimit: integer(block['gasLimit']),
        gasUsed: integer(block['gasUsed']),
        baseFeePerGas: orNull(block['baseFeePerGas'], text),
        miner: text(block['miner']),
        transactions: array(block['transactions'], transactionHash)
      }
    })
  },
  getTransaction: {
    request: ([hash]) => ({ method: 'eth_getTransactionByHash', params: [hash] }),
    answer: (result) => orNull(result, (found) => {
      const tx = record(found)
      return {
        hash: text(tx['hash']),
        blockHash: orNull(tx['blockHash'], text),
        blockNumber: orNull(tx['blockNumber'], integer),
        from: text(tx['from']),
        to: orNull(tx['to'], text),
        nonce: integer(tx['nonce']),
        value: text(tx['value']),
        gas: integer(tx['gas']),
        gasPrice: orNull(tx['gasPrice'], text),
        maxFeePerGas: orNull(tx['maxFeePerGas'], text),
        maxPriorityFeePerGas: orNull(tx['maxPriorityFeePerGas'], text),
        input: bytes(tx['input'] ?? '0x'),
        type: integer(tx['type'] ?? '0x0')
      }
    })
  },
  getTransactionReceipt: {
    request: ([hash]) => ({ method: 'eth_getTransactionReceipt', params: [hash] }),
    answer: (result) => orNull(result, (found) => {
      const receipt = record(found)
      return {
        transactionHash: text(receipt['transactionHash']),
        blockHash: text(receipt['blockHash']),
        blockNumber: integer(receipt['blockNumber']),
        status: orNull(receipt['status'], integer),
        gasUsed: integer(receipt['gasUsed']),
        effectiveGasPrice: text(receipt['effectiveGasPrice'] ?? '0x0'),
        contractAddress: orNull(receipt['contractAddress'], text),
        logs: array(receipt['logs'], log)
      }
    })
  },
  getLogs: {
    request: ([filter]) => ({ method: 'eth_getLogs', params: [Object.fromEntries(Object.entries(record(filter)).filter(([, field]) => field !== undefined))] }),
    answer: (result) => array(result, log)
  },
  sendRawTransaction: { request: ([transaction]) => ({ method: 'eth_sendRawTransaction', params: [hexOf(transaction as Uint8Array)] }), answer: asIs },
  getProof: {
    request: ([address, keys, block]) => ({ method: 'eth_getProof', params: [address, keys, latest(block)] }),
    answer: (result) => {
      const proof = record(result)
      return {
        address: text(proof['address']),
        balance: text(proof['balance']),
        nonce: integer(proof['nonce']),
        codeHash: text(proof['codeHash']),
        storageHash: text(proof['storageHash']),
        accountProof: array(proof['accountProof'], bytes),
        storageProof: array(proof['storageProof'], (entry) => {
          const slot = record(entry)
          return { key: text(slot['key']), value: text(slot['value']), proof: array(slot['proof'], bytes) }
        })
      }
    }
  }
}

/**
 * What a refusal of the host means to a page. The host names its reason in words; `invalid` is the default, and a log query over a range that cannot be answered
 * is a `limit` the page narrows, with the words that say so.
 */
function failedRefusal (fn: string, reason: string): never {
  const words = fn === 'getLogs' ? logRefusalWords(reason) : undefined
  return words === undefined ? failedWith('invalid') : failedWith('limit', words)
}

export function failedAs (fn: string, reply: Extract<EthRpcReply, { ok: false }>): never {
  // A gas estimate that reverts is how a page learns the transaction would fail: the page's own transaction, not a provider's absence.
  if (fn === 'estimateGas' && reply.failure === 'reverted') return failedWith('invalid')
  // A transaction no followed block holds yet stays an `unavailable` for every internal caller, which tells it from one that is gone (a payment waits on it); a page is given the words, and the shim answers it `null`.
  if ((fn === 'getTransactionReceipt' || fn === 'getTransaction') && reply.failure === 'unavailable' && notYetInABlock(reply.reason)) return failedWith('unavailable', NOT_YET_WORDS)
  return reply.failure === 'refused' ? failedRefusal(fn, reply.reason) : failedWith('unavailable')
}

/** `call`'s three-way answer: a revert is an answer, and an offchain lookup the node was told not to follow is one too. */
function callAnswer (reply: EthRpcReply): unknown {
  if (!reply.ok) {
    if (reply.failure === 'reverted') return { data: null, revert: bytes(reply.data ?? '0x'), offchainLookup: null }
    return failedAs('call', reply)
  }
  return reply.offchainLookup === undefined ? NET_FUNCTIONS['call']?.answer(reply.result) : { data: null, revert: null, offchainLookup: bytes(reply.offchainLookup) }
}

/**
 * A send's reply. The router tries the next provider when this one is `unavailable`, which for a broadcast would send the
 * transaction twice, so that code is for a reply that says nothing was sent. A send whose outcome is not known, and a host
 * that stays silent, are a `timeout`: the page reads the transaction by its hash. A server's refusal is `invalid` in the words of
 * the reason the host named, one of a closed set, so the page is told what was wrong and never what the server said.
 */
export async function sent (ask: () => Promise<EthRpcReply>): Promise<unknown> {
  let reply: EthRpcReply
  try {
    reply = await ask()
  } catch {
    throw fail('timeout', 'the call took too long')
  }
  if (reply.ok) return NET_FUNCTIONS['sendRawTransaction']?.answer(reply.result)
  if (reply.failure === 'unavailable') return failedWith('unavailable')
  if (reply.failure === 'rejected') {
    const reason = sendRefusalOf(reply.reason)
    return failedWith('invalid', reason === undefined ? undefined : SEND_REFUSAL_WORDS[reason])
  }
  if (reply.failure === 'refused') return failedWith('invalid')
  throw fail('timeout', 'the call took too long')
}

export function createEthNetProvider (verifier: Pick<BuiltinVerifier, 'verifierEthRpc'>, env: BuiltinEnvironment): CodeProvider {
  return {
    id: ETH_NET_PROVIDER_ID,
    name: HELIOS_NAME,
    where: 'this computer',
    codes: ['ETH_NET_0_1'],
    servesTunnel: true,
    ...(env.lightClientOff === undefined ? {} : { switchedOff: env.lightClientOff }),
    async call (_code, fn, args, context) {
      const read = Object.hasOwn(NET_FUNCTIONS, fn) ? NET_FUNCTIONS[fn] : undefined
      if (read === undefined) throw fail('unavailable', 'no provider can answer this call now')
      // A nested read (a price) is made as the browser for a party: the route is that party's, never the browser's direct one.
      const parties = servedForHost(env, context)
      const { sender, tunnel } = parties
      const origin = routeOriginOf(parties) ?? parties.caller
      const { method, params, ccipRead } = read.request(args)
      // Older history is answered by the servers only for a caller that asked `'with'`: one that did not, or that asked `'only'`, is answered as ever, by what the client proves.
      const history = context.proof === 'with' && UNPROVEN_HISTORY.has(fn)
      const ask = async (): Promise<EthRpcReply> => await verifier.verifierEthRpc(origin, method, params, msLeft(env, context), ccipRead, context.signal, undefined, sender, tunnel, history)
      if (fn === 'sendRawTransaction') return await sent(ask)
      const reply = fn === 'getLogs' ? await countedLogRead(env.noteLogRead, 'ethereum', ask) : await ask()
      // What the client checked of this very answer, said as an installed node says it: the router hands it to a caller that asked for proof and to no other.
      if (reply.ok && reply.answeredBy.proven) context.prove?.(reply.answeredBy.block)
      if (fn === 'call') return callAnswer(reply)
      return reply.ok ? read.answer(reply.result) : failedAs(fn, reply)
    }
  }
}

/** What a read of the light client answered, and whether the client checked this very answer. */
export interface ProvenRead {
  readonly value: unknown
  /** `EthAnsweredBy.proven` of the reply: checked against the consensus the light client follows. Not every method can be, and a fixture never is. */
  readonly proven: boolean
  readonly block?: number
}

export interface ProvenReadOptions {
  /** The internal principal the read is made as. */
  readonly caller: string
  /** The party the read serves, when a site caused it: its route is the one used, as the provider picks it. */
  readonly onBehalfOf?: string
  readonly signal: AbortSignal
  readonly deadlineMs: number
  /** A test network, answered only while the person has test networks on; mainnet when absent. */
  readonly network?: EthNetwork
}

/**
 * A read for an internal caller that keeps what the router's answer drops: whether the light client proved it.
 * It sends the same request through the same host call as the provider, and is main-only: no module result carries the flag, so
 * no other provider can claim it. A write is not offered here.
 */
export function createEthProvenRead (verifier: Pick<BuiltinVerifier, 'verifierEthRpc'>): (fn: string, args: Args, options: ProvenReadOptions) => Promise<ProvenRead> {
  return async (fn, args, options) => {
    const read = Object.hasOwn(NET_FUNCTIONS, fn) && fn !== 'sendRawTransaction' ? NET_FUNCTIONS[fn] : undefined
    if (read === undefined) throw fail('unavailable', 'no provider can answer this call now')
    const { method, params, ccipRead } = read.request(args)
    const origin = routeOriginOf({ caller: options.caller, ...(options.onBehalfOf === undefined ? {} : { onBehalfOf: options.onBehalfOf }) }) ?? options.caller
    const reply = await verifier.verifierEthRpc(origin, method, params, options.deadlineMs, ccipRead, options.signal, options.network)
    const value = fn === 'call' ? callAnswer(reply) : reply.ok ? read.answer(reply.result) : failedAs(fn, reply)
    return { value, proven: reply.ok && reply.answeredBy.proven, ...(reply.ok && reply.answeredBy.block !== undefined ? { block: reply.answeredBy.block } : {}) }
  }
}
