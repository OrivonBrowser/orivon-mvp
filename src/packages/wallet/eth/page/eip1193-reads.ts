// How the answer of a read is turned back into what a JSON-RPC node answers (EIP-1193 reads). The request side, and the errors a dApp reads, are `eip1193.ts`'s.
import { hexOfBytes, hexOfNumber, internalError, ProviderRpcError } from './eip1193.js'
import type { ReadShape } from './eip1193.js'

type Fields = Readonly<Record<string, unknown>>

const asFields = (value: unknown): Fields => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw internalError()
  return value as Fields
}
const asNumber = (value: unknown): string => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw internalError()
  return hexOfNumber(value)
}
const asText = (value: unknown): string => {
  if (typeof value !== 'string') throw internalError()
  return value
}
const asBytes = (value: unknown): string => {
  if (!(value instanceof Uint8Array)) throw internalError()
  return hexOfBytes(value)
}
const asList = (value: unknown): readonly unknown[] => {
  if (!Array.isArray(value)) throw internalError()
  return value as readonly unknown[]
}
/** A field a node leaves null (a pending transaction has no block yet) is answered null; one the module always sets is read as it is. */
const orNull = (value: unknown, read: (inner: unknown) => string): string | null => value === null ? null : read(value)

function logOf (value: unknown): Fields {
  const log = asFields(value)
  return { address: asText(log['address']), topics: asList(log['topics']).map(asText), data: asBytes(log['data']), blockNumber: asNumber(log['blockNumber']), transactionHash: asText(log['transactionHash']), logIndex: asNumber(log['logIndex']), removed: log['removed'] === true }
}

/**
 * The module's answer to a read, as a JSON-RPC node answers it: counts, numbers and bytes as hexadecimal, amounts as the module already spells them.
 * What the module does not carry (a block's difficulty and logs bloom, a receipt's index and sender) is absent, not made up. A revert is the error a node
 * gives for it, with the return data a library decodes the reason from.
 */
export function readResult (shape: ReadShape, value: unknown): unknown {
  switch (shape) {
    case 'quantity': return asNumber(value)
    case 'text': return asText(value)
    case 'bytes': return asBytes(value)
    case 'call': {
      const answer = asFields(value)
      if (answer['revert'] instanceof Uint8Array) throw new ProviderRpcError(3, 'execution reverted', hexOfBytes(answer['revert']))
      if (answer['data'] instanceof Uint8Array) return hexOfBytes(answer['data'])
      // An offchain lookup is followed by the node itself unless asked not to, and this mapping never asks.
      throw internalError()
    }
    case 'block': {
      if (value === null) return null
      const block = asFields(value)
      return {
        number: asNumber(block['number']),
        hash: asText(block['hash']),
        parentHash: asText(block['parentHash']),
        timestamp: asNumber(block['timestamp']),
        gasLimit: asNumber(block['gasLimit']),
        gasUsed: asNumber(block['gasUsed']),
        ...(block['baseFeePerGas'] === null ? {} : { baseFeePerGas: asText(block['baseFeePerGas']) }),
        miner: asText(block['miner']),
        transactions: asList(block['transactions']).map(asText)
      }
    }
    case 'transaction': {
      if (value === null) return null
      const tx = asFields(value)
      const optional = (name: string): Fields => tx[name] === null ? {} : { [name]: asText(tx[name]) }
      return {
        hash: asText(tx['hash']),
        blockHash: orNull(tx['blockHash'], asText),
        blockNumber: orNull(tx['blockNumber'], asNumber),
        from: asText(tx['from']),
        to: orNull(tx['to'], asText),
        nonce: asNumber(tx['nonce']),
        value: asText(tx['value']),
        gas: asNumber(tx['gas']),
        ...optional('gasPrice'),
        ...optional('maxFeePerGas'),
        ...optional('maxPriorityFeePerGas'),
        input: asBytes(tx['input']),
        type: asNumber(tx['type'])
      }
    }
    case 'receipt': {
      if (value === null) return null
      const receipt = asFields(value)
      return {
        transactionHash: asText(receipt['transactionHash']),
        blockHash: asText(receipt['blockHash']),
        blockNumber: asNumber(receipt['blockNumber']),
        status: orNull(receipt['status'], asNumber),
        gasUsed: asNumber(receipt['gasUsed']),
        effectiveGasPrice: asText(receipt['effectiveGasPrice']),
        contractAddress: orNull(receipt['contractAddress'], asText),
        logs: asList(receipt['logs']).map(logOf)
      }
    }
    case 'logs': return asList(value).map(logOf)
    case 'fee-history': {
      const history = asFields(value)
      return {
        oldestBlock: asNumber(history['oldestBlock']),
        baseFeePerGas: asList(history['baseFeePerGas']).map(asText),
        gasUsedRatio: asList(history['gasUsedRatio']),
        ...(history['reward'] === null || history['reward'] === undefined ? {} : { reward: asList(history['reward']).map((row) => asList(row).map(asText)) })
      }
    }
  }
}
