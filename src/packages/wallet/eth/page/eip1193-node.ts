// The methods of a JSON-RPC node that a page asks of `window.ethereum` beside those a wallet is for: reads the network module answers, answers that need no
// node, filters, and a transaction signed elsewhere. One request in, a plan out, as `./eip1193.ts` does; undefined for a method that is not one of these.
import { invalidParams } from './eip1193-errors.js'
import { HEX_BYTES, NO_VALUE, addressParam, blockParam, bytesOfHex, hashParam, logFilterParam, optionalBlock, paramRange, whole } from './eip1193-params.js'
import type { EthereumPlan, ReadShape } from './eip1193-plan.js'

const MAX_PROOF_KEYS = 32
const MAX_HASHED_BYTES = 65_536

const read = (fn: string, args: readonly unknown[], shape: ReadShape): EthereumPlan => ({ kind: 'read', fn, args, shape })
const value = (answer: unknown): EthereumPlan => ({ kind: 'value', value: answer })

/** A word of storage or a key of it, as 32 bytes: a page may write it as a shorter number. */
function wordParam (given: unknown): string {
  if (typeof given !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(given)) throw invalidParams('A storage slot is a hexadecimal number of at most 32 bytes.')
  return `0x${given.slice(2).padStart(64, '0')}`
}

function dataParam (given: unknown): Uint8Array {
  if (typeof given !== 'string' || !HEX_BYTES.test(given) || given.length > 2 + 2 * MAX_HASHED_BYTES) throw invalidParams('The data must be hexadecimal bytes.')
  return bytesOfHex(given)
}

/** The hash a block is named by, or a number or a tag. */
const namedBlock = (method: string, given: unknown): string => method.includes('ByHash') || method.includes('BlockHash') ? hashParam(given, 'The block hash') : blockParam(given)

const only = (params: unknown): void => { paramRange(params, 0, 0) }
const one = (params: unknown): unknown => paramRange(params, 1, 1)[0]

function idParam (params: unknown): string {
  const id = one(params)
  if (typeof id !== 'string' || id.length === 0 || id.length > 66) throw invalidParams('A filter id is a hexadecimal string.')
  return id
}

export function nodePlan (method: string, params: unknown): EthereumPlan | undefined {
  switch (method) {
    case 'eth_getBlockByHash': {
      const [hash, full] = paramRange(params, 1, 2)
      if (!NO_VALUE(full) && typeof full !== 'boolean') throw invalidParams('Whether to return the transactions in full must be true or false.')
      return read('getBlock', [hashParam(hash, 'The block hash'), ...(full === true ? [{ full: true }] : [])], 'block')
    }
    case 'eth_getStorageAt': {
      const [address, slot, block] = paramRange(params, 2, 3)
      return read('getStorageAt', [addressParam(address, 'The address'), wordParam(slot), ...optionalBlock(block)], 'bytes')
    }
    case 'eth_getProof': {
      const [address, keys, block] = paramRange(params, 2, 3)
      if (!Array.isArray(keys) || keys.length > MAX_PROOF_KEYS) throw invalidParams(`The storage keys are a list of at most ${String(MAX_PROOF_KEYS)}.`)
      return read('getProof', [addressParam(address, 'The address'), keys.map(wordParam), ...optionalBlock(block)], 'proof')
    }
    case 'eth_getBlockTransactionCountByNumber':
    case 'eth_getBlockTransactionCountByHash': return read('getBlock', [namedBlock(method, one(params))], 'block-count')
    case 'eth_getUncleCountByBlockNumber':
    case 'eth_getUncleCountByBlockHash': return read('getBlock', [namedBlock(method, one(params))], 'uncle-count')
    case 'eth_getTransactionByBlockNumberAndIndex':
    case 'eth_getTransactionByBlockHashAndIndex': {
      const [block, index] = paramRange(params, 2, 2)
      return { kind: 'transaction-at', block: namedBlock(method, block), index: whole(index, 'The index') }
    }
    case 'eth_syncing': only(params); return value(false)
    case 'eth_mining': only(params); return value(false)
    case 'eth_hashrate': only(params); return value('0x0')
    case 'net_listening': only(params); return value(true)
    case 'web3_clientVersion': only(params); return value('Orivon')
    case 'eth_coinbase': only(params); return { kind: 'coinbase' }
    case 'web3_sha3': return { kind: 'hash', data: dataParam(one(params)) }
    case 'personal_ecRecover': {
      const [message, signature] = paramRange(params, 2, 2)
      if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw invalidParams('A signature is 65 bytes.')
      // Read as `personal_sign` reads its message, so that the two agree.
      const bytes = typeof message !== 'string' ? undefined : message.startsWith('0x') && HEX_BYTES.test(message) ? dataParam(message) : new TextEncoder().encode(message)
      if (bytes === undefined || bytes.length > MAX_HASHED_BYTES) throw invalidParams('The message must be a string.')
      return { kind: 'recover', message: bytes, signature: signature as `0x${string}` }
    }
    case 'eth_sendRawTransaction': {
      const raw = dataParam(one(params))
      if (raw.length === 0) throw invalidParams('The transaction is empty.')
      return { kind: 'send-raw', raw }
    }
    case 'eth_newFilter': return { kind: 'filter-new', of: 'logs', filter: logFilterParam(one(params)) }
    case 'eth_newBlockFilter': only(params); return { kind: 'filter-new', of: 'blocks' }
    case 'eth_newPendingTransactionFilter': paramRange(params, 0, 1); return { kind: 'filter-new', of: 'pending' }
    case 'eth_getFilterChanges': return { kind: 'filter-changes', id: idParam(params) }
    case 'eth_getFilterLogs': return { kind: 'filter-logs', id: idParam(params) }
    case 'eth_uninstallFilter': return { kind: 'filter-uninstall', id: idParam(params) }
    default: return undefined
  }
}
