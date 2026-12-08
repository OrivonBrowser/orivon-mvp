// ETH_NET_0_1's functions as the requests a light client answers and the shapes its replies take, and what a failed reply means to an asker: shared by the provider the
// browser runs (`eth-net.ts`) and by the page of the package that answers the same codes. Pure: nothing here imports Electron or a Node module, so a page bundles it.
// A reply that does not have the module's shape throws what `eth-values.ts` throws (an `invalid` the browser made).

import { notYetInABlock } from '../../../packages/helios/integration/light-client/helios-errors.js'
import { sendRefusalOf } from '../../../packages/helios/integration/light-client/send-refusal.js'
import type { EthRpcReply } from '../../../protocols/verifier-host/protocol.js'
import { NOT_YET_WORDS, SEND_REFUSAL_WORDS, logRefusalWords } from '../page-words.js'
import { array, bytes, hexOf, integer, log, orNull, quantity, record, text, transactionHash, transactionParam } from './eth-values.js'

/** The functions the light client cannot prove for history older than it follows, which the execution servers answer to a caller that asked for proof, marked unproven. */
export const UNPROVEN_HISTORY: ReadonlySet<string> = new Set(['getLogs', 'getTransaction'])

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


/** What a failed reply means to the asker: the code the router reads, and one of the browser's own closed sets of words for it. */
export interface EthFailure {
  readonly code: 'invalid' | 'limit' | 'unavailable' | 'timeout'
  readonly words?: string
}

/** A reply read as the module's function reads it: the value, or the failure the asker is told. */
export type EthOutcome = { readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly failure: EthFailure }

/** How a host's refusal reads to a page: `invalid`, or for a log query over a range that cannot be answered a `limit` the page narrows, with the words that say so. */
function refusalOf (fn: string, reason: string): EthFailure {
  const words = fn === 'getLogs' ? logRefusalWords(reason) : undefined
  return words === undefined ? { code: 'invalid' } : { code: 'limit', words }
}

/** What a reply that did not answer means to the asker of `fn`. */
export function failureOf (fn: string, reply: Extract<EthRpcReply, { ok: false }>): EthFailure {
  // A gas estimate that reverts is how a page learns the transaction would fail: the page's own transaction, not a provider's absence.
  if (fn === 'estimateGas' && reply.failure === 'reverted') return { code: 'invalid' }
  // A transaction no followed block holds yet stays an `unavailable` for every internal caller, which tells it from one that is gone (a payment waits on it); a page is given the words, and the shim answers it `null`.
  if ((fn === 'getTransactionReceipt' || fn === 'getTransaction') && reply.failure === 'unavailable' && notYetInABlock(reply.reason)) return { code: 'unavailable', words: NOT_YET_WORDS }
  return reply.failure === 'refused' ? refusalOf(fn, reply.reason) : { code: 'unavailable' }
}

/**
 * `outcomeOf`'s read of a send's reply. The router tries the next provider when a read is `unavailable`, which for a broadcast would send the transaction twice, so that code is
 * for a reply that says nothing was sent. A send whose outcome is not known is a `timeout`: the page reads the transaction by its hash. A server's refusal is `invalid` in the
 * words of the reason the host named, one of a closed set, so the page is told what was wrong and never what the server said.
 */
function sendOutcome (reply: EthRpcReply): EthOutcome {
  if (reply.ok) return { ok: true, value: NET_FUNCTIONS['sendRawTransaction']?.answer(reply.result) }
  if (reply.failure === 'unavailable') return { ok: false, failure: { code: 'unavailable' } }
  if (reply.failure === 'rejected') {
    const reason = sendRefusalOf(reply.reason)
    return { ok: false, failure: { code: 'invalid', ...(reason === undefined ? {} : { words: SEND_REFUSAL_WORDS[reason] }) } }
  }
  if (reply.failure === 'refused') return { ok: false, failure: { code: 'invalid' } }
  return { ok: false, failure: { code: 'timeout' } }
}

/**
 * `call`'s answer: a revert is an answer, and so is an offchain lookup the node was told not to follow. Gnosis Chain's module declares no `offchainLookup` member, so there the lookup is
 * reported in `revert` like any other.
 */
function callOutcome (reply: EthRpcReply, form: 'ethereum' | 'gnosis'): EthOutcome {
  if (!reply.ok) {
    if (reply.failure === 'reverted') return { ok: true, value: form === 'ethereum' ? { data: null, revert: bytes(reply.data ?? '0x'), offchainLookup: null } : { data: null, revert: bytes(reply.data ?? '0x') } }
    return { ok: false, failure: failureOf('call', reply) }
  }
  if (form === 'gnosis') return { ok: true, value: reply.offchainLookup === undefined ? { data: bytes(reply.result), revert: null } : { data: null, revert: bytes(reply.offchainLookup) } }
  return { ok: true, value: reply.offchainLookup === undefined ? NET_FUNCTIONS['call']?.answer(reply.result) : { data: null, revert: null, offchainLookup: bytes(reply.offchainLookup) } }
}

/** What `reply`, the host's answer to the request of `fn`, is to the asker: the value the module declares, or the failure it is told. */
export function outcomeOf (fn: string, reply: EthRpcReply, form: 'ethereum' | 'gnosis' = 'ethereum'): EthOutcome {
  if (fn === 'sendRawTransaction') return sendOutcome(reply)
  if (fn === 'call') return callOutcome(reply, form)
  const read = Object.hasOwn(NET_FUNCTIONS, fn) ? NET_FUNCTIONS[fn] : undefined
  if (read === undefined) return { ok: false, failure: { code: 'unavailable' } }
  return reply.ok ? { ok: true, value: read.answer(reply.result) } : { ok: false, failure: failureOf(fn, reply) }
}
