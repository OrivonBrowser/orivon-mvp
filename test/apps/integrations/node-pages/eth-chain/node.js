// An Ethereum node that is a page and mines what it is sent: it provides ETH_NET_0_1, both groups, over a small chain it holds in memory (chain.js). It answers the nonce of each
// sender, a gas estimate, a price, a block for each mined transaction, its receipt, a call from the table a spec fills, and takes `sendRawTransaction`, which the chain mines at once
// unless a spec holds it. The page also gives a spec the means to run the chain (`chainHold`, `chainRelease`, `chainSetCall`, `chainOnMined`, `chainReverts`, `chainTakeNonce`) and
// to read it (`chainSnapshot`, `chainNonce`) through the host seam's `call`: the chain is in the page, so a spec sees what the browser's own node would only report.
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const BALANCE = '0xde0b6b3a7640000'
const CODE = Uint8Array.of(0x60, 0x01)
const SLOT = Uint8Array.from({ length: 32 }, (_, i) => i === 31 ? 0x2a : 0)
const ESTIMATE = 21_000
const TIP = '0x59682f00'
/** The widest range of blocks one log query may cover. */
const MAX_LOG_RANGE = 1024

const chain = window.minedChain.create(window.chainOptions ?? {})
const quantity = (value) => `0x${value.toString(16)}`
const bytesOf = (hex) => Uint8Array.from(hex.slice(2).match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
const hexOf = (bytes) => `0x${Array.from(bytes ?? [], (byte) => byte.toString(16).padStart(2, '0')).join('')}`
const refuse = (code, message) => Object.assign(new Error(message), { code })

function account (address) {
  if (typeof address !== 'string' || !ADDRESS.test(address)) throw refuse('invalid', 'not an address')
  return address.toLowerCase()
}

const unknown = () => { throw refuse('unavailable', 'this node does not hold that') }

/** What a transaction is, as `getTransaction` tells it. */
function transactionObject ({ tx, at }) {
  return {
    hash: tx.hash,
    blockHash: at === undefined ? null : chain.blockObject(at.block).hash,
    blockNumber: at === undefined ? null : at.block,
    from: tx.from,
    to: tx.to === '' ? null : tx.to,
    nonce: tx.nonce,
    value: quantity(tx.value),
    gas: Number(tx.gas),
    gasPrice: quantity(at?.effectiveGasPrice ?? tx.maxFeePerGas),
    maxFeePerGas: quantity(tx.maxFeePerGas),
    maxPriorityFeePerGas: quantity(tx.maxPriorityFeePerGas),
    input: bytesOf(tx.data),
    type: tx.type
  }
}

const implementation = {
  chainId: () => chain.chainId,
  blockNumber: () => chain.head(),
  getBalance: (_context, address) => { account(address); return BALANCE },
  getTransactionCount: (_context, address, block) => {
    const count = chain.count(account(address), block ?? 'latest')
    if (count === undefined) throw window.orivonIntegration.unavailable('header not found')
    return count
  },
  getCode: (_context, address) => { account(address); return CODE },
  getStorageAt: (_context, address) => { account(address); return SLOT },
  call: (_context, transaction, block) => {
    const data = hexOf(transaction?.data)
    chain.calls.push({ to: transaction?.to ?? null, data, from: transaction?.from ?? null, block: String(block ?? 'latest') })
    const answered = chain.call(transaction?.to, data, block ?? 'latest')
    if (answered === undefined) throw window.orivonIntegration.unavailable('header not found')
    if (answered.revert !== undefined) return { data: null, revert: bytesOf(answered.revert), offchainLookup: null }
    return { data: bytesOf(answered.data ?? '0x'), revert: null, offchainLookup: null }
  },
  estimateGas: () => ESTIMATE,
  gasPrice: () => quantity(chain.gasPrice),
  maxPriorityFeePerGas: () => TIP,
  feeHistory: () => ({ oldestBlock: chain.head(), baseFeePerGas: ['0x1', '0x1'], gasUsedRatio: [0.5], reward: null }),
  getBlock: (_context, tag) => chain.block(tag),
  getTransaction: (_context, hash) => {
    const found = chain.transaction(hash)
    return found === undefined ? null : transactionObject(found)
  },
  getTransactionReceipt: (_context, hash) => {
    const found = chain.receipt(hash)
    if (found === null) return null
    return {
      transactionHash: found.tx.hash,
      blockHash: chain.blockObject(found.block).hash,
      blockNumber: found.block,
      status: found.status,
      gasUsed: Number(found.gasUsed),
      effectiveGasPrice: quantity(found.effectiveGasPrice),
      contractAddress: null,
      logs: []
    }
  },
  getLogs: (_context, filter) => {
    const from = Number.parseInt(filter?.fromBlock ?? '0x0', 16)
    const to = Number.parseInt(filter?.toBlock ?? '0x0', 16)
    if (!Number.isFinite(from) || !Number.isFinite(to)) throw refuse('invalid', 'not a block range')
    if (to - from > MAX_LOG_RANGE) throw refuse('limit', 'that range is wider than this node scans')
    return []
  },
  getProof: unknown,
  sendRawTransaction: (_context, bytes) => {
    if (!(bytes instanceof Uint8Array)) throw window.orivonIntegration.refusal('these bytes are not a signed transaction')
    const taken = chain.send(bytes)
    if (taken.refused !== undefined) throw window.orivonIntegration.refusal(taken.refused, taken.refused)
    return taken.hash
  }
}

/** What a spec reads of the chain: the transactions sent, mined and waiting, how often each was handed over, each address's count and the calls asked. */
window.chainSnapshot = () => chain.snapshot()
/** The count of `address` as the head holds it: the first nonce for one that has sent nothing. */
window.chainNonce = (address) => chain.nonceOf(address)
/** Keeps the transactions taken from now on out of every block: `true`, or the ones that match `{ data, nonce, from }`; `false` stops holding, and releases nothing. */
window.chainHold = (spec) => { chain.setHold(spec); return true }
/** Puts held transactions into blocks, all or the first `count`, and says what was mined. */
window.chainRelease = (count) => chain.release(count ?? Infinity).map((entry) => ({ hash: entry.tx.hash, block: entry.block, status: entry.status }))
/** Mines a transaction the wallet did not send at `nonce` for `from` (the last address that asked or sent when it is left out): `{ nonce, from }`. */
window.chainTakeNonce = ({ nonce, from }) => { const entry = chain.takeNonce(nonce, from); return { hash: entry.tx.hash, block: entry.block } }
/** What `to` answers to a call with `data` from the head's block on, `answer` being hexadecimal bytes or `{ revert }` hexadecimal: `{ to, data, answer }`. */
window.chainSetCall = ({ to, data, answer }) => { chain.setCall(to, data, answer); return true }
/** Runs `calls` (each `{ to, data, answer }`, as `chainSetCall` takes them) after a transaction with `data` is mined and did not revert: `{ data, calls }`. */
window.chainOnMined = ({ data, calls }) => { chain.onMined(data, calls); return true }
/** Makes the transactions with `data` mine with status 0. */
window.chainReverts = (data) => { chain.markReverts(data); return true }

window.orivonIntegration.provide('ETH_NET_0_1', implementation)
