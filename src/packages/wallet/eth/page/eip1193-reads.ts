// How the answer of a read is turned back into what a JSON-RPC node answers (EIP-1193 reads). The request side, and the errors a dApp reads, are `eip1193.ts`'s.
import { hexOfBytes, hexOfNumber, internalError, ProviderRpcError, unsupportedMethod } from './eip1193.js'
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

type Read = (value: unknown) => unknown

/** The optional members the module's answer has, each written as a node writes it. One the node did not give is not written. */
function given (value: Fields, readers: Readonly<Record<string, Read>>): Fields {
  const out: Record<string, unknown> = {}
  for (const [name, read] of Object.entries(readers)) if (value[name] !== undefined) out[name] = value[name] === null ? null : read(value[name])
  return out
}

const texts = (value: unknown): readonly string[] => asList(value).map(asText)

/** The storage keys of an account, which the module joins into one byte string. */
function keysOf (value: unknown): readonly string[] {
  const bytes = asBytes(value)
  return Array.from({ length: (bytes.length - 2) / 64 }, (_, index) => `0x${bytes.slice(2 + index * 64, 66 + index * 64)}`)
}

const accessList = (value: unknown): readonly Fields[] => asList(value).map((item) => {
  const entry = asFields(item)
  return { address: asText(entry['address']), storageKeys: keysOf(entry['storageKeys']) }
})

const authorizations = (value: unknown): readonly Fields[] => asList(value).map((item) => {
  const entry = asFields(item)
  return { chainId: asText(entry['chainId']), address: asText(entry['address']), nonce: asText(entry['nonce']), yParity: asNumber(entry['yParity']), r: asText(entry['r']), s: asText(entry['s']) }
})

const withdrawals = (value: unknown): readonly Fields[] => asList(value).map((item) => {
  const entry = asFields(item)
  return { index: asNumber(entry['index']), validatorIndex: asNumber(entry['validatorIndex']), address: asText(entry['address']), amount: asText(entry['amount']) }
})

function logOf (value: unknown): Fields {
  const log = asFields(value)
  return {
    address: asText(log['address']),
    topics: texts(log['topics']),
    data: asBytes(log['data']),
    blockNumber: asNumber(log['blockNumber']),
    transactionHash: asText(log['transactionHash']),
    logIndex: asNumber(log['logIndex']),
    removed: log['removed'] === true,
    ...given(log, { blockHash: asText, transactionIndex: asNumber, blockTimestamp: asNumber })
  }
}

function transactionOf (value: unknown): Fields {
  const tx = asFields(value)
  const optional = (name: string): Fields => tx[name] === null ? {} : { [name]: asText(tx[name]) }
  return {
    hash: asText(tx['hash']),
    blockHash: orNull(tx['blockHash'], asText),
    blockNumber: orNull(tx['blockNumber'], asNumber),
    // A transaction no block holds has no place in one.
    ...(tx['blockNumber'] === null && { transactionIndex: null }),
    from: asText(tx['from']),
    to: orNull(tx['to'], asText),
    nonce: asNumber(tx['nonce']),
    value: asText(tx['value']),
    gas: asNumber(tx['gas']),
    ...optional('gasPrice'),
    ...optional('maxFeePerGas'),
    ...optional('maxPriorityFeePerGas'),
    input: asBytes(tx['input']),
    type: asNumber(tx['type']),
    ...given(tx, { transactionIndex: asNumber, chainId: asNumber, v: asText, r: asText, s: asText, yParity: asNumber, accessList, maxFeePerBlobGas: asText, blobVersionedHashes: texts, authorizationList: authorizations })
  }
}

function blockOf (value: unknown): Fields {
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
    transactions: block['fullTransactions'] === undefined ? texts(block['transactions']) : asList(block['fullTransactions']).map(transactionOf),
    ...given(block, {
      difficulty: asText,
      totalDifficulty: asText,
      extraData: asBytes,
      logsBloom: asBytes,
      mixHash: asText,
      nonce: asText,
      receiptsRoot: asText,
      sha3Uncles: asText,
      size: asNumber,
      stateRoot: asText,
      transactionsRoot: asText,
      withdrawalsRoot: asText,
      withdrawals,
      uncles: texts,
      blobGasUsed: asNumber,
      excessBlobGas: asNumber,
      parentBeaconBlockRoot: asText,
      requestsHash: asText
    })
  }
}

function receiptOf (value: unknown): Fields {
  const receipt = asFields(value)
  return {
    transactionHash: asText(receipt['transactionHash']),
    blockHash: asText(receipt['blockHash']),
    blockNumber: asNumber(receipt['blockNumber']),
    status: orNull(receipt['status'], asNumber),
    gasUsed: asNumber(receipt['gasUsed']),
    effectiveGasPrice: asText(receipt['effectiveGasPrice']),
    contractAddress: orNull(receipt['contractAddress'], asText),
    logs: asList(receipt['logs']).map(logOf),
    ...given(receipt, { from: asText, to: asText, transactionIndex: asNumber, cumulativeGasUsed: asNumber, logsBloom: asBytes, type: asNumber, blobGasUsed: asNumber, blobGasPrice: asText })
  }
}

function proofOf (value: unknown): Fields {
  const proof = asFields(value)
  const nodes = (list: unknown): readonly string[] => asList(list).map(asBytes)
  return {
    address: asText(proof['address']),
    balance: asText(proof['balance']),
    nonce: asNumber(proof['nonce']),
    codeHash: asText(proof['codeHash']),
    storageHash: asText(proof['storageHash']),
    accountProof: nodes(proof['accountProof']),
    storageProof: asList(proof['storageProof']).map((item) => {
      const slot = asFields(item)
      return { key: asText(slot['key']), value: asText(slot['value']), proof: nodes(slot['proof']) }
    })
  }
}

/**
 * The logs of `logs` that `filter` asks for, by the parts of it a node may not read: its `blockHash` and its choices of topics. A node that does read them
 * answers nothing this leaves out.
 */
export function matchingLogs (filter: unknown, logs: unknown): unknown {
  const { blockHash, topicChoices } = asFields(filter)
  const choices = topicChoices === undefined ? [] : asList(topicChoices).map((position) => asList(position).map((topic) => asText(topic).toLowerCase()))
  return asList(logs).filter((item) => {
    const log = asFields(item)
    if (typeof blockHash === 'string' && typeof log['blockHash'] === 'string' && log['blockHash'].toLowerCase() !== blockHash.toLowerCase()) return false
    const topics = texts(log['topics'])
    return choices.every((position, at) => position.length === 0 || position.includes(topics[at]?.toLowerCase() ?? ''))
  })
}

/**
 * The module's answer to a read, as a JSON-RPC node answers it: counts, numbers and bytes as hexadecimal, amounts as the module already spells them.
 * What the node did not give is absent, not made up. A revert is the error a node gives for it, with the return data a library decodes the reason from.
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
    case 'access-list': {
      const answer = asFields(value)
      if (answer['revert'] instanceof Uint8Array) throw new ProviderRpcError(3, 'execution reverted', hexOfBytes(answer['revert']))
      // A node that only calls answers no list.
      if (answer['accessList'] === undefined) throw unsupportedMethod()
      return { accessList: accessList(answer['accessList']), gasUsed: asNumber(answer['gasUsed']) }
    }
    case 'block': return value === null ? null : blockOf(value)
    case 'transaction': return value === null ? null : transactionOf(value)
    case 'receipt': return value === null ? null : receiptOf(value)
    case 'block-count': return value === null ? null : hexOfNumber(asList(asFields(value)['transactions']).length)
    case 'uncle-count': {
      if (value === null) return null
      const uncles = asFields(value)['uncles']
      return hexOfNumber(uncles === undefined ? 0 : asList(uncles).length)
    }
    case 'proof': return proofOf(value)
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
