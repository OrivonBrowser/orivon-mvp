// A small Ethereum chain that mines what it is sent, kept in memory by a page that is a network node, for the specs that send transactions one after another and need the node to
// answer as one does at each step: a nonce per sender, a block that rises with each mined transaction, receipts with a status, calls whose answer changes when a step is mined, a
// transaction held out of every block, and a foreign transaction that takes a nonce. It has no contracts: a call answers what a spec put in its table, and a transaction changes the
// table only through `onMined`. A transaction is read from its signed bytes (legacy, EIP-2930 and EIP-1559) and its sender is the address its signature recovers to, so the chain
// holds no key. It reads the helpers of `window.fixtureEthereum` and `window.fixtureSecp`; the chain is `window.minedChain.create(options)`.
(() => {
const { addressOfKey, bytesOfInteger, concat, hex, integerOf, keccak256, rlp, unrlp } = window.fixtureEthereum
const { recoverPublicKey } = window.fixtureSecp

const FOREIGN_TO = '0x00000000000000000000000000000000000000f0'
const BASE_TIMESTAMP = 0x65000000
const SECONDS_PER_BLOCK = 12
const EMPTY = new Uint8Array()
const quantity = (value) => `0x${value.toString(16)}`
const text = (bytes) => `0x${hex(bytes)}`
const hashOf = (number) => text(keccak256(Uint8Array.from({ length: 32 }, (_, i) => Number((BigInt(number) >> BigInt(8 * (31 - i))) & 0xffn))))
const addressText = (bytes) => bytes.length === 0 ? '' : text(bytes)

/** What a transaction carries, read from its signed bytes, or null when they are none of the envelopes this chain takes. The sender is the address the signature recovers to. */
function parseTransaction (raw) {
  if (!(raw instanceof Uint8Array) || raw.length === 0) return null
  const legacy = raw[0] >= 0xc0
  const type = legacy ? 0 : raw[0]
  if (!legacy && (type < 1 || type > 2)) return null
  const items = unrlp(type === 0 ? raw : raw.slice(1))
  if (!Array.isArray(items) || items.some((item, at) => !(item instanceof Uint8Array) && !(type !== 0 && at === (type === 1 ? 7 : 8)))) return null
  let fields
  let signing
  let recovery
  let chainId
  if (type === 0) {
    if (items.length !== 9) return null
    const v = integerOf(items[6])
    if (v >= 35n) {
      chainId = (v - 35n) / 2n
      recovery = Number((v - 35n) % 2n)
      signing = keccak256(rlp([...items.slice(0, 6), bytesOfInteger(chainId), EMPTY, EMPTY]))
    } else if (v === 27n || v === 28n) {
      recovery = Number(v - 27n)
      signing = keccak256(rlp(items.slice(0, 6)))
    } else {
      return null
    }
    fields = { nonce: items[0], price: items[1], gas: items[2], to: items[3], value: items[4], data: items[5], r: items[7], s: items[8] }
  } else if (type === 1) {
    if (items.length !== 11) return null
    chainId = integerOf(items[0])
    recovery = Number(integerOf(items[8]))
    signing = keccak256(concat(Uint8Array.of(1), rlp(items.slice(0, 8))))
    fields = { nonce: items[1], price: items[2], gas: items[3], to: items[4], value: items[5], data: items[6], r: items[9], s: items[10] }
  } else {
    if (items.length !== 12) return null
    chainId = integerOf(items[0])
    recovery = Number(integerOf(items[9]))
    signing = keccak256(concat(Uint8Array.of(2), rlp(items.slice(0, 9))))
    fields = { nonce: items[1], tip: items[2], price: items[3], gas: items[4], to: items[5], value: items[6], data: items[7], r: items[10], s: items[11] }
  }
  if ((fields.to.length !== 0 && fields.to.length !== 20) || (type !== 0 && recovery > 1)) return null
  const key = recoverPublicKey(signing, integerOf(fields.r), integerOf(fields.s), recovery)
  if (key === null) return null
  const cap = integerOf(fields.price)
  return {
    raw: text(raw),
    hash: text(keccak256(raw)),
    from: text(addressOfKey(key)),
    nonce: Number(integerOf(fields.nonce)),
    to: addressText(fields.to),
    data: text(fields.data),
    value: integerOf(fields.value),
    chainId: chainId === undefined ? undefined : Number(chainId),
    gas: integerOf(fields.gas),
    maxFeePerGas: cap,
    maxPriorityFeePerGas: fields.tip === undefined ? cap : integerOf(fields.tip),
    type
  }
}

/**
 * The chain. `chainId` is the chain it answers for and the only one it takes a transaction for; `firstNonce` the count of an address that has sent nothing; `startBlock` the head
 * before any transaction; `gasPrice` (a BigInt or a hexadecimal quantity) the price a block charges, never above a transaction's cap.
 */
function create ({ chainId = 1, firstNonce = 5, startBlock = 256, gasPrice = 1_000_000_000n } = {}) {
  const price = BigInt(gasPrice)
  const sent = []
  const sendCounts = new Map()
  const mined = []
  const reverts = new Set()
  const receipts = new Map()
  const blocks = new Map()
  const accounts = new Map()
  const table = new Map()
  const effects = new Map()
  const calls = []
  const state = { head: startBlock, last: undefined, hold: false }
  blocks.set(hashOf(state.head), state.head)

  const accountOf = (address) => {
    const key = address.toLowerCase()
    let found = accounts.get(key)
    if (found === undefined) {
      found = { next: firstNonce, pool: new Map() }
      accounts.set(key, found)
    }
    return found
  }
  const callKey = (to, data) => `${(to ?? '').toLowerCase()}:${(data ?? '0x').toLowerCase()}`
  /** Whether a transaction taken now is kept out of every block: `hold` is a boolean, or the match of a transaction: its `data`, its `nonce` or its `from`. */
  const holds = (tx) => {
    const spec = state.hold
    if (typeof spec === 'boolean') return spec
    return (spec.data === undefined || spec.data.toLowerCase() === tx.data) && (spec.nonce === undefined || spec.nonce === tx.nonce) && (spec.from === undefined || spec.from.toLowerCase() === tx.from)
  }
  const pooledHashes = () => new Set([...accounts.values()].flatMap((account) => [...account.pool.values()].map((entry) => entry.tx.hash)))

  /** The block a tag or a quantity names, or undefined for one after the head. A tag the chain has no state for is the head. */
  function blockAt (tag) {
    if (tag === 'earliest') return 0
    if (typeof tag === 'string' && /^0x[0-9a-f]+$/i.test(tag)) {
      const number = BigInt(tag)
      return number <= BigInt(state.head) ? Number(number) : undefined
    }
    return state.head
  }

  function put (tx, foreign, status) {
    state.head += 1
    blocks.set(hashOf(state.head), state.head)
    const entry = { tx, block: state.head, status, gasUsed: foreign ? 21_000n : gasUsedOf(tx), effectiveGasPrice: price < tx.maxFeePerGas ? price : tx.maxFeePerGas, foreign }
    mined.push(entry)
    receipts.set(tx.hash, entry)
    accountOf(tx.from).next += 1
    return entry
  }

  /** The gas a mined transaction uses: 21000 and 16 for each byte of data, never above its limit. */
  function gasUsedOf (tx) {
    const intrinsic = 21_000n + 16n * BigInt((tx.data.length - 2) / 2)
    return intrinsic < tx.gas ? intrinsic : tx.gas
  }

  function mine (tx) {
    accountOf(tx.from).pool.delete(tx.nonce)
    const reverted = [...reverts].some((marked) => marked.toLowerCase() === tx.data)
    const entry = put(tx, false, reverted ? 0 : 1)
    if (!reverted) for (const effect of effects.get(tx.data) ?? []) setCall(effect.to, effect.data, effect.answer)
    return entry
  }

  /** Every transaction that is next in its sender's order and not held goes into a block of its own. */
  function mineReady () {
    for (const account of accounts.values()) {
      for (let next = account.pool.get(account.next); next !== undefined && !next.held; next = account.pool.get(account.next)) mine(next.tx)
    }
  }

  /** A node replaces a pooled transaction only for one whose fee cap and tip are both a tenth higher. */
  const outbids = (old, next) => next.maxFeePerGas * 100n >= old.maxFeePerGas * 110n && next.maxPriorityFeePerGas * 100n >= old.maxPriorityFeePerGas * 110n

  /** Takes a signed transaction: `{ hash }`, or `{ refused }` with the words a node says. */
  function send (bytes) {
    const raw = text(bytes)
    sendCounts.set(raw, (sendCounts.get(raw) ?? 0) + 1)
    const parsed = parseTransaction(bytes)
    if (parsed === null) return { refused: 'invalid transaction' }
    const tx = { ...parsed, chainId: parsed.chainId ?? chainId, headWhenSent: state.head }
    if (tx.chainId !== chainId) return { refused: `invalid chain id for signer: have ${String(tx.chainId)} want ${String(chainId)}` }
    const account = accountOf(tx.from)
    state.last = tx.from
    if (tx.nonce < account.next) return { refused: `nonce too low: next nonce ${String(account.next)}, tx nonce ${String(tx.nonce)}` }
    const same = account.pool.get(tx.nonce)
    if (same?.tx.hash === tx.hash) return { refused: 'already known' }
    if (same !== undefined && !outbids(same.tx, tx)) return { refused: 'replacement transaction underpriced' }
    sent.push(tx)
    account.pool.set(tx.nonce, { tx, held: holds(tx) })
    mineReady()
    return { hash: tx.hash }
  }

  /** The count of an address at `tag`: undefined when the tag names a block after the head. */
  function count (address, tag) {
    const account = accountOf(address)
    state.last = address.toLowerCase()
    if (tag === 'pending') {
      let next = account.next
      while (account.pool.has(next)) next += 1
      return next
    }
    const at = blockAt(tag)
    if (at === undefined) return undefined
    if (at === state.head) return account.next
    return firstNonce + mined.filter((each) => each.tx.from === address.toLowerCase() && each.block <= at).length
  }

  /** What `to` answers to a call with `data` at `tag`: `{ data }`, `{ revert }`, `{}` when the table holds nothing, or undefined for a block after the head. */
  function call (to, data, tag) {
    const at = blockAt(tag)
    if (at === undefined) return undefined
    let found
    for (const entry of table.get(callKey(to, data)) ?? []) if (entry.block <= at) found = entry.answer
    if (found === undefined) return {}
    return typeof found === 'string' ? { data: found } : { revert: found.revert }
  }

  function setCall (to, data, answer) {
    const key = callKey(to, data)
    table.set(key, [...table.get(key) ?? [], { block: state.head, answer }])
  }

  const transactionOf = (hash) => {
    const found = receipts.get(hash)
    if (found !== undefined) return { tx: found.tx, at: found }
    const waiting = pooledHashes().has(hash) ? sent.find((tx) => tx.hash === hash) : undefined
    return waiting === undefined ? undefined : { tx: waiting, at: undefined }
  }

  function blockObject (number) {
    const inside = mined.filter((each) => each.block === number)
    return {
      number,
      hash: hashOf(number),
      parentHash: number === 0 ? `0x${'00'.repeat(32)}` : hashOf(number - 1),
      timestamp: BASE_TIMESTAMP + number * SECONDS_PER_BLOCK,
      gasLimit: 30_000_000,
      gasUsed: Number(inside.reduce((sum, each) => sum + each.gasUsed, 0n)),
      baseFeePerGas: null,
      miner: FOREIGN_TO,
      transactions: inside.map((each) => each.tx.hash)
    }
  }

  return {
    chainId,
    head: () => state.head,
    send,
    count,
    call,
    setCall,
    blockAt,
    blockObject,
    /** The block a tag, a quantity or a hash names, as a block object, or null. */
    block (tag) {
      const byHash = typeof tag === 'string' && tag.length === 66 ? blocks.get(tag.toLowerCase()) : undefined
      const at = byHash ?? blockAt(tag)
      return at === undefined ? null : blockObject(at)
    },
    receipt: (hash) => receipts.get(String(hash).toLowerCase()) ?? null,
    transaction: (hash) => transactionOf(String(hash).toLowerCase()),
    nonceOf: (address) => accountOf(address).next,
    gasPrice: price,
    /** The data whose transactions mine with status 0. */
    markReverts: (data) => { reverts.add(String(data).toLowerCase()) },
    /** Runs the calls after a transaction with `data` is mined and did not revert: each `{ to, data, answer }` is set from the block it is in. */
    onMined (data, list) {
      const key = String(data).toLowerCase()
      effects.set(key, [...effects.get(key) ?? [], ...list])
    },
    /**
     * Whether a transaction taken from now on is kept out of every block until `release`: a boolean, or the transactions that match `{ data, nonce, from }`.
     * Setting it to false does not release what is held.
     */
    setHold: (spec) => { state.hold = spec },
    /** Puts held transactions into blocks: all, or the first `howMany` taken. What is behind a nonce that is not in a block waits. */
    release (howMany = Infinity) {
      const before = mined.length
      let left = howMany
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
    /** Mines a transaction the wallet did not send at `nonce`, which must be the sender's next one; what was held there is dropped. */
    takeNonce (nonce, from = state.last) {
      if (from === undefined) throw new Error('takeNonce: no address has asked for its count or sent a transaction yet; pass `from`')
      const account = accountOf(from)
      if (nonce !== account.next) throw new Error(`takeNonce(${String(nonce)}): the next nonce of ${from} is ${String(account.next)}`)
      account.pool.delete(nonce)
      const tx = {
        raw: '', hash: text(keccak256(new TextEncoder().encode(`foreign:${from.toLowerCase()}:${String(nonce)}`))), from: from.toLowerCase(), nonce, to: FOREIGN_TO, data: '0x', value: 0n,
        chainId, gas: 21_000n, maxFeePerGas: price, maxPriorityFeePerGas: 0n, headWhenSent: state.head, type: 2
      }
      const entry = put(tx, true, 1)
      mineReady()
      return entry
    },
    /** What a spec reads of the chain, in values a message carries: every amount a hexadecimal quantity. */
    snapshot () {
      const waiting = pooledHashes()
      const plain = (tx) => ({ ...tx, value: quantity(tx.value), gas: quantity(tx.gas), maxFeePerGas: quantity(tx.maxFeePerGas), maxPriorityFeePerGas: quantity(tx.maxPriorityFeePerGas) })
      const minedPlain = (entry) => ({ tx: plain(entry.tx), block: entry.block, status: entry.status, gasUsed: quantity(entry.gasUsed), effectiveGasPrice: quantity(entry.effectiveGasPrice), foreign: entry.foreign })
      return {
        head: state.head,
        sent: sent.map(plain),
        mined: mined.map(minedPlain),
        pending: sent.filter((tx) => waiting.has(tx.hash)).map(plain),
        sendCounts: [...sendCounts],
        nonces: Object.fromEntries([...accounts].map(([address, account]) => [address, account.next])),
        calls: calls.map((each) => ({ ...each }))
      }
    },
    /** What the node was asked by a call: its address, data, sender and block, as it was handed them. */
    calls
  }
}

window.minedChain = { create, parseTransaction }
})()
