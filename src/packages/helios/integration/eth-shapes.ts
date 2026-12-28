// What ETH_NET_0_1 declares for a block, a transaction, a receipt and a log, from the JSON-RPC object a light client or a node answers. Beside the members
// every answer has, each optional one is passed on only when the source gave it: none is made up, and a source that gives fewer is still answered for.
import { array, bytes, integer, orNull, record, text, transactionHash } from './eth-values.js'

type Read = (value: unknown) => unknown
type Fields = Record<string, unknown>

/** The members of `source` named in `readers` that it has, read as the module declares them; one it lacks, or answers null, is left out. */
function givenFields (source: Fields, readers: Readonly<Record<string, Read>>): Fields {
  const out: Fields = {}
  for (const [name, read] of Object.entries(readers)) {
    const value = source[name]
    if (value !== undefined && value !== null) out[name] = read(value)
  }
  return out
}

/** A list of accounts with the storage each is to read: the keys of one account joined into one byte string, 32 bytes a key. */
export const accessList: Read = (value) => array(value, (item) => {
  const entry = record(item)
  return { address: text(entry['address']), storageKeys: bytes(`0x${array(entry['storageKeys'], (key) => text(key).slice(2)).join('')}`) }
})

const withdrawal: Read = (value) => {
  const entry = record(value)
  return { index: integer(entry['index']), validatorIndex: integer(entry['validatorIndex']), address: text(entry['address']), amount: text(entry['amount']) }
}

const authorization: Read = (value) => {
  const entry = record(value)
  return { chainId: text(entry['chainId']), address: text(entry['address']), nonce: text(entry['nonce']), yParity: integer(entry['yParity']), r: text(entry['r']), s: text(entry['s']) }
}

export function logShape (value: unknown): Fields {
  const entry = record(value)
  return {
    address: text(entry['address']),
    topics: array(entry['topics'], text),
    data: bytes(entry['data']),
    blockNumber: integer(entry['blockNumber']),
    transactionHash: text(entry['transactionHash']),
    logIndex: integer(entry['logIndex']),
    removed: entry['removed'] === true,
    ...givenFields(entry, { blockHash: text, transactionIndex: integer, blockTimestamp: integer })
  }
}

export function transactionShape (value: unknown): Fields {
  const tx = record(value)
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
    type: integer(tx['type'] ?? '0x0'),
    ...givenFields(tx, {
      transactionIndex: integer,
      chainId: integer,
      v: text,
      r: text,
      s: text,
      yParity: integer,
      accessList,
      maxFeePerBlobGas: text,
      blobVersionedHashes: (value) => array(value, text),
      authorizationList: (value) => array(value, authorization)
    })
  }
}

export function receiptShape (value: unknown): Fields {
  const receipt = record(value)
  return {
    transactionHash: text(receipt['transactionHash']),
    blockHash: text(receipt['blockHash']),
    blockNumber: integer(receipt['blockNumber']),
    status: orNull(receipt['status'], integer),
    gasUsed: integer(receipt['gasUsed']),
    effectiveGasPrice: text(receipt['effectiveGasPrice'] ?? '0x0'),
    contractAddress: orNull(receipt['contractAddress'], text),
    logs: array(receipt['logs'], logShape),
    ...givenFields(receipt, {
      from: text,
      transactionIndex: integer,
      cumulativeGasUsed: integer,
      logsBloom: bytes,
      type: integer,
      blobGasUsed: integer,
      blobGasPrice: text
    }),
    // A contract creation has no recipient, which a source says with null.
    ...(receipt['to'] === undefined ? {} : { to: orNull(receipt['to'], text) })
  }
}

export function blockShape (value: unknown): Fields {
  const block = record(value)
  const transactions = array(block['transactions'], (item) => item)
  const whole = transactions.length > 0 && transactions.every((item) => typeof item === 'object' && item !== null)
  return {
    number: integer(block['number']),
    hash: text(block['hash']),
    parentHash: text(block['parentHash']),
    timestamp: integer(block['timestamp']),
    gasLimit: integer(block['gasLimit']),
    gasUsed: integer(block['gasUsed']),
    baseFeePerGas: orNull(block['baseFeePerGas'], text),
    miner: text(block['miner']),
    transactions: transactions.map(transactionHash),
    ...(whole && { fullTransactions: transactions.map(transactionShape) }),
    ...givenFields(block, {
      difficulty: text,
      totalDifficulty: text,
      extraData: bytes,
      logsBloom: bytes,
      mixHash: text,
      nonce: text,
      receiptsRoot: text,
      sha3Uncles: text,
      size: integer,
      stateRoot: text,
      transactionsRoot: text,
      withdrawalsRoot: text,
      withdrawals: (value) => array(value, withdrawal),
      uncles: (value) => array(value, text),
      blobGasUsed: integer,
      excessBlobGas: integer,
      parentBeaconBlockRoot: text,
      requestsHash: text
    })
  }
}
