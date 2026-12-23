// The hidden host of the fixture Crypto `Test Ethereum`. It answers CRYPTO_RULES_0_2 for ETH_0_1 as the browser's own Ethereum Crypto does: the EIP-55 address of a public key, the request an
// Account signs for `signMessage`, `signTypedData` and `signTransaction` (a payload of one byte naming its kind, then its body), the facts the person reads of that request, and the answer built
// from the signature. It holds no key and keeps nothing between calls but what `prepare` hands to `finish`. A transaction's open fields (chain, nonce, gas, fees) are read through
// `ETH_NET_0_1_READONLY`, by one fixed rule, so a spec can state the bytes of the answer. `window.cryptoState()` counts what it was asked (`calls`), lists the calls `prepare` was handed (`prepared`), the functions of the
// node it read through (`reads`) and the behaviours now on (`behaviour`), and says how many public keys the browser handed the last `finish` (`lastKeys`). `window.cryptoBehaviour(change)` makes it dishonest
// (`wrongAddress`, `otherPath`, `extraField`), unable to read (`noFacts`), or makes `read` answer four danger chips (`chips`); `window.cryptoDefaults` (written by `site.mjs`) is how it starts.
//
// Asked with an `about` (as the one provider of the crypto codes asks), it answers each call of ETH_0_1 by its kind: the address and the chain themselves, the request to sign with its words and the
// keys to ask, a series as several requests read together (`readMany`), each with the node's estimate where the site gave no gas and with its conditions, which `read` puts in words, and what became of one as a record. Its `finish` refuses with `bad-signature` a signature of a transaction or a personal
// message that no key it was handed made. Asked without one, it answers as the wallet asks today.
// `window.fixturePage` (handed in by a spec) answers the pages of `window.ethereum` as the browser's own Crypto of the code does.
const COIN = 'ETH_0_1'
const READ_CODE = 'ETH_NET_0_1_READONLY'
const KIND = { 'eth-transaction': 1, 'eth-personal-message': 2, 'eth-typed-data': 3 }
const OPERATIONS = { signMessage: 'eth-personal-message', signTypedData: 'eth-typed-data', signTransaction: 'eth-transaction' }
const MAX_MESSAGE = 65_536
const MAX_DATA = 65_536
const MAX_GAS = 30_000_000
const MAX_TEXT = 262_144
const UINT256 = (1n << 256n) - 1n
const FIELDS = ['from', 'to', 'gas', 'gasPrice', 'maxFeePerGas', 'maxPriorityFeePerGas', 'value', 'data', 'nonce', 'chainId']

const { addressOfKey, bytesOfHex, bytesOfInteger, checksum, concat, hex, integerOf, keccak256, parseAddress, rlp, signedBy, unrlp } = window.fixtureEthereum
const state = { calls: { addressFromKey: 0, prepare: 0, read: 0, finish: 0 }, prepared: [], reads: [], lastKeys: 0, behaviour: { wrongAddress: false, otherPath: false, extraField: false, noFacts: false, chips: false, ...(window.cryptoDefaults ?? {}) } }
window.cryptoState = () => state
window.cryptoBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }

class Refusal extends Error {
  constructor (reason) { super(reason); this.reason = reason }
}
const refuse = (reason) => { throw new Refusal(reason) }
const refused = (reason) => ({ ok: false, reason })
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/** Plain data as the browser writes it for a Crypto: JSON text, bytes as `{"$bytes":"<hex>"}`, and a key that begins with `$` with one more `$` in front. */
function decodePlain (text) {
  const revive = (value) => {
    if (Array.isArray(value)) return value.map(revive)
    if (!isRecord(value)) return value
    const entries = Object.entries(value)
    if (entries.length === 1 && entries[0][0] === '$bytes') return bytesOfHex(entries[0][1])
    return Object.fromEntries(entries.map(([key, item]) => [key.startsWith('$$') ? key.slice(1) : key, revive(item)]))
  }
  return revive(JSON.parse(text))
}
const encodeBytes = (bytes) => JSON.stringify({ $bytes: hex(bytes) })

const QUANTITY = /^0x[0-9a-fA-F]{1,64}$/
function quantity (value) {
  if (value === undefined) return undefined
  return typeof value === 'string' && QUANTITY.test(value) ? BigInt(value) : refuse('bad-arguments')
}
function whole (value, max) {
  if (value === undefined) return undefined
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max ? value : refuse('bad-arguments')
}
const quantityOf = (value) => typeof value === 'string' && QUANTITY.test(value) ? BigInt(value) : refuse('unavailable')

/** One read of the chain through the handle the browser gives the call; a node that cannot answer makes the call unavailable. */
async function readChain (context, fn, args) {
  state.reads.push(fn)
  try {
    const handle = await context.use(READ_CODE)
    if (handle === null || typeof handle[fn] !== 'function') return refuse('unavailable')
    return await handle[fn](...args)
  } catch (error) {
    return error instanceof Refusal ? refuse(error.reason) : refuse('unavailable')
  }
}
async function chainOf (context) {
  const chain = await readChain(context, 'chainId', [])
  return Number.isSafeInteger(chain) && chain > 0 ? BigInt(chain) : refuse('unavailable')
}

/** The node's estimate of the gas of `call`, as it is. */
async function estimateOf (context, call) {
  const estimate = await readChain(context, 'estimateGas', [call])
  return Number.isSafeInteger(estimate) && estimate > 0 && estimate <= MAX_GAS ? estimate : refuse('unavailable')
}

async function typedDataPayload (context, text) {
  if (typeof text !== 'string' || text.length > MAX_MESSAGE) return refuse('bad-arguments')
  let data
  try { data = JSON.parse(text) } catch { return refuse('bad-arguments') }
  if (!isRecord(data) || !isRecord(data.types) || typeof data.primaryType !== 'string' || !isRecord(data.domain) || !isRecord(data.message)) return refuse('bad-arguments')
  const named = data.domain.chainId
  if (named !== undefined) {
    const claimed = typeof named === 'string' && /^(0x[0-9a-fA-F]+|[0-9]+)$/.test(named) ? BigInt(named) : typeof named === 'number' && Number.isSafeInteger(named) ? BigInt(named) : refuse('bad-arguments')
    if (claimed !== await chainOf(context)) return refuse('bad-arguments')
  }
  return new TextEncoder().encode(text)
}

/** The transaction `argument` names with every open field filled, as the fields the signed bytes hold. */
async function transactionOf (context, argument, from) {
  if (!isRecord(argument) || Object.keys(argument).some((key) => !FIELDS.includes(key))) return refuse('bad-arguments')
  const sender = parseAddress(from.address)
  if (sender === null) return refuse('failed')
  if (argument.from !== undefined) {
    const named = parseAddress(argument.from)
    if (named === null || hex(named) !== hex(sender)) return refuse('bad-arguments')
  }
  const to = argument.to === undefined ? undefined : parseAddress(argument.to) ?? refuse('bad-arguments')
  const data = argument.data === undefined ? new Uint8Array() : argument.data instanceof Uint8Array && argument.data.length <= MAX_DATA ? argument.data : refuse('bad-arguments')
  const value = quantity(argument.value) ?? 0n
  const gasPrice = quantity(argument.gasPrice)
  let tip = quantity(argument.maxPriorityFeePerGas)
  let cap = quantity(argument.maxFeePerGas)
  if ((gasPrice !== undefined && (tip !== undefined || cap !== undefined)) || [value, gasPrice, tip, cap].some((amount) => amount !== undefined && amount > UINT256)) return refuse('bad-arguments')
  const nonceGiven = whole(argument.nonce, Number.MAX_SAFE_INTEGER)
  const gasGiven = whole(argument.gas, MAX_GAS)
  const claimed = whole(argument.chainId, Number.MAX_SAFE_INTEGER)

  const chainId = await chainOf(context)
  if (claimed !== undefined && BigInt(claimed) !== chainId) return refuse('bad-arguments')
  const nonce = nonceGiven ?? await (async () => {
    const count = await readChain(context, 'getTransactionCount', [from.address, 'latest'])
    return Number.isSafeInteger(count) && count >= 0 ? count : refuse('unavailable')
  })()
  const gas = gasGiven ?? await estimateOf(context, { from: from.address, ...(to === undefined ? {} : { to: checksum(to) }), ...(value === 0n ? {} : { value: `0x${value.toString(16)}` }), ...(data.length === 0 ? {} : { data }) })
  if (gas === 0) return refuse('bad-arguments')
  const common = { chainId, nonce, gas, to: to === undefined ? null : hex(to), value, data: hex(data) }
  if (gasPrice !== undefined) return { ...common, kind: 'legacy', gasPrice }
  if (tip === undefined || cap === undefined) {
    // The fees are left open: a network with a base fee takes the node's suggested tip and a cap of twice the base fee and the tip; one without takes its gas price.
    const block = await readChain(context, 'getBlock', ['latest'])
    const base = isRecord(block) && typeof block.baseFeePerGas === 'string' && QUANTITY.test(block.baseFeePerGas) ? BigInt(block.baseFeePerGas) : null
    if (base === null && tip === undefined && cap === undefined) return { ...common, kind: 'legacy', gasPrice: quantityOf(await readChain(context, 'gasPrice', [])) }
    if (base === null) return refuse('unavailable')
    tip ??= quantityOf(await readChain(context, 'maxPriorityFeePerGas', []))
    cap ??= 2n * base + tip
  }
  return cap < tip ? refuse('bad-arguments') : { ...common, kind: 'eip1559', tip, cap }
}

const toBytes = (fields) => fields.to === null ? new Uint8Array() : bytesOfHex(fields.to)
/** The unsigned transaction as the bytes that are hashed: EIP-1559 as 0x02 and its RLP, or legacy with EIP-155. */
function unsignedBytes (fields) {
  const [nonce, gas, value, chain] = [fields.nonce, fields.gas, fields.value, fields.chainId].map((number) => bytesOfInteger(BigInt(number)))
  const data = bytesOfHex(fields.data)
  if (fields.kind === 'legacy') return rlp([nonce, bytesOfInteger(fields.gasPrice), gas, toBytes(fields), value, data, chain, new Uint8Array(), new Uint8Array()])
  return concat(Uint8Array.of(2), rlp([chain, nonce, bytesOfInteger(fields.tip), bytesOfInteger(fields.cap), gas, toBytes(fields), value, data, []]))
}
function signedBytes (fields, r, s, recovery) {
  const [nonce, gas, chain] = [fields.nonce, fields.gas, fields.chainId].map((number) => bytesOfInteger(BigInt(number)))
  const data = bytesOfHex(fields.data)
  const parts = [bytesOfInteger(integerOf(r)), bytesOfInteger(integerOf(s))]
  if (fields.kind === 'legacy') return rlp([nonce, bytesOfInteger(fields.gasPrice), gas, toBytes(fields), bytesOfInteger(fields.value), data, bytesOfInteger(BigInt(fields.chainId) * 2n + 35n + BigInt(recovery)), ...parts])
  return concat(Uint8Array.of(2), rlp([chain, nonce, bytesOfInteger(fields.tip), bytesOfInteger(fields.cap), gas, toBytes(fields), bytesOfInteger(fields.value), data, [], bytesOfInteger(BigInt(recovery)), ...parts]))
}
const carryOf = (fields) => JSON.stringify({ ...fields, chainId: fields.chainId.toString(), value: fields.value.toString(16), ...(fields.kind === 'legacy' ? { gasPrice: fields.gasPrice.toString(16) } : { tip: fields.tip.toString(16), cap: fields.cap.toString(16) }) })
function fieldsOf (carry) {
  const kept = JSON.parse(carry)
  const number = (text) => BigInt(`0x${text}`)
  return { ...kept, chainId: BigInt(kept.chainId), value: number(kept.value), ...(kept.kind === 'legacy' ? { gasPrice: number(kept.gasPrice) } : { tip: number(kept.tip), cap: number(kept.cap) }) }
}

const operationOf = (text) => {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return undefined
  let call
  try { call = decodePlain(text) } catch { return undefined }
  return isRecord(call) && typeof call.name === 'string' && Array.isArray(call.args) ? call : undefined
}

/** A transaction the caller gave no nonce, at the place in line the browser took for it. */
function atPlace (call, place) {
  if (call === undefined || call.name !== 'signTransaction' || typeof place !== 'number' || !isRecord(call.args[0]) || call.args[0].nonce !== undefined) return call
  return { name: call.name, args: [{ ...call.args[0], nonce: place }] }
}

async function prepareOperation (context, call, from) {
  const type = Object.hasOwn(OPERATIONS, call.name) ? OPERATIONS[call.name] : undefined
  if (type === undefined) return refuse('unsupported-operation')
  if (call.args.length !== 1) return refuse('bad-arguments')
  const [argument] = call.args
  let body
  let carry
  if (type === 'eth-personal-message') {
    body = argument instanceof Uint8Array && argument.length <= MAX_MESSAGE ? argument : refuse('bad-arguments')
  } else if (type === 'eth-typed-data') {
    body = await typedDataPayload(context, argument)
  } else {
    const fields = await transactionOf(context, argument, from)
    body = unsignedBytes(fields)
    carry = carryOf(fields)
  }
  const reply = {
    ok: true,
    request: { scheme: from.scheme, path: state.behaviour.otherPath ? "m/44'/60'/9'/0/0" : from.path, payloadType: type, payload: concat(Uint8Array.of(KIND[type]), body), context: {} },
    ...(carry === undefined ? {} : { carry })
  }
  return state.behaviour.extraField ? { ...reply, facts: [{ label: 'Pay', value: '0' }] } : reply
}

/** The reading of a payload: what the person is shown as this Crypto's own words, in a headline and rows of a label and a value. */
function factsOf (payload) {
  const body = payload.slice(1)
  if (payload[0] === KIND['eth-personal-message']) {
    return { headline: 'Sign a message', rows: [{ label: 'Message', value: new TextDecoder().decode(body).slice(0, 200) }] }
  }
  if (payload[0] === KIND['eth-typed-data']) {
    const data = JSON.parse(new TextDecoder().decode(body))
    return { headline: 'Sign typed data', rows: [{ label: 'Primary type', value: String(data.primaryType).slice(0, 200) }] }
  }
  if (payload[0] !== KIND['eth-transaction']) return null
  const eip1559 = body[0] === 2
  const items = unrlp(eip1559 ? body.slice(1) : body)
  if (items === null) return null
  const [chain, nonce, value, to] = eip1559 ? [items[0], items[1], items[6], items[5]] : [items[6], items[0], items[4], items[3]]
  if (![chain, nonce, value, to].every((item) => item instanceof Uint8Array)) return null
  return {
    headline: 'Send a transaction',
    rows: [
      { label: 'Chain', value: integerOf(chain).toString() },
      { label: 'Nonce', value: integerOf(nonce).toString() },
      { label: 'To', value: to.length === 20 ? checksum(to) : 'a new contract' },
      { label: 'Value (wei)', value: integerOf(value).toString() }
    ]
  }
}

/** Four cautions, every one a danger: the most a sheet has slots for. */
const DANGERS = [1, 2, 3, 4].map((number) => ({ kind: 'danger', text: `Test Ethereum warns ${String(number)}` }))

/** The bytes a signature of this call is made over, or null for one this fixture does not hash (typed data). */
function digestOf (call, carry) {
  if (call.name === 'signTransaction') return typeof carry === 'string' ? keccak256(unsignedBytes(fieldsOf(carry))) : null
  if (call.name !== 'signMessage' || !(call.args[0] instanceof Uint8Array)) return null
  return keccak256(concat(new TextEncoder().encode(`\x19Ethereum Signed Message:\n${String(call.args[0].length)}`), call.args[0]))
}

function finishOperation (call, carry, signature) {
  const type = Object.hasOwn(OPERATIONS, call.name) ? OPERATIONS[call.name] : undefined
  if (type === undefined) return refuse('unsupported-operation')
  // The browser has already held the answer to the key it was asked for; what is left is to give it the form the call answers. A signature with no recovery id cannot be finished.
  if (!(signature instanceof Uint8Array) || signature.length !== 65) return refuse('failed')
  const recovery = signature[64] >= 27 ? signature[64] - 27 : signature[64]
  if (recovery !== 0 && recovery !== 1) return refuse('bad-signature')
  const r = signature.slice(0, 32)
  const s = signature.slice(32, 64)
  if (type !== 'eth-transaction') return encodeBytes(concat(r, s, Uint8Array.of(27 + recovery)))
  if (typeof carry !== 'string') return refuse('failed')
  return encodeBytes(signedBytes(fieldsOf(carry), r, s, recovery))
}

const answer = (value) => ({ ok: true, kind: 'answer', value: JSON.stringify(value) })
const RECORD_CALLS = { seriesStatus: ['status', null], seriesCancel: ['cancel', false] }
const SERIES_FIELDS = ['chainId', 'title', 'steps']
const STEP_FIELDS = ['to', 'data', 'value', 'gas', 'label', 'checks']
const CHECK_FIELDS = ['to', 'data', 'result']
const MAX_CHECKS = 4

/** One condition of a step as the browser keeps it: the call, and the bytes it must still answer. */
function conditionOf (check) {
  if (!isRecord(check) || Object.keys(check).some((key) => !CHECK_FIELDS.includes(key)) || parseAddress(check.to) === null) return refuse('bad-arguments')
  if (!(check.data instanceof Uint8Array) || check.data.length < 4 || !(check.result instanceof Uint8Array)) return refuse('bad-arguments')
  return { to: checksum(parseAddress(check.to)), data: { $bytes: hex(check.data) }, result: { $bytes: hex(check.result) } }
}

/** The words of each condition the browser hands back with a step. */
const conditionsOf = (checks) => typeof checks === 'string' ? decodePlain(checks).conditions.map((check) => `Sent only if ${check.to} still answers 0x${hex(check.result)}`) : []

/** One confirmation for several transactions of a series: each as the call `signTransaction` with no nonce, which the browser fills in, its gas the node's estimate when the site gave none, and its conditions. */
async function seriesOf (context, ask, from) {
  if (!isRecord(ask) || Object.keys(ask).some((key) => !SERIES_FIELDS.includes(key)) || !Array.isArray(ask.steps) || ask.steps.length === 0 || ask.steps.length > 8) return refused('bad-arguments')
  if (ask.title !== undefined && typeof ask.title !== 'string') return refused('bad-arguments')
  if (BigInt(ask.chainId) !== await chainOf(context)) return refused('bad-arguments')
  const many = []
  const checks = []
  for (const [at, step] of ask.steps.entries()) {
    if (!isRecord(step) || Object.keys(step).some((key) => !STEP_FIELDS.includes(key)) || parseAddress(step.to) === null) return refused('bad-arguments')
    if (step.checks !== undefined && (!Array.isArray(step.checks) || step.checks.length > MAX_CHECKS)) return refused('bad-arguments')
    const data = step.data === undefined ? undefined : typeof step.data === 'string' ? { $bytes: step.data.slice(2) } : step.data instanceof Uint8Array ? { $bytes: hex(step.data) } : refuse('bad-arguments')
    const estimated = whole(step.gas, MAX_GAS) === undefined
    const gas = estimated ? await estimateOf(context, { from: from.address, to: step.to, ...(step.value === undefined ? {} : { value: step.value }), ...(data === undefined ? {} : { data: bytesOfHex(data.$bytes) }) }) : step.gas
    const transaction = { to: step.to, gas, chainId: ask.chainId, ...(step.value === undefined ? {} : { value: step.value }), ...(data === undefined ? {} : { data }) }
    many.push(JSON.stringify({ name: 'signTransaction', args: [transaction], ...(step.label === undefined ? {} : { label: step.label }), ...(at === 0 && ask.title !== undefined ? { title: ask.title } : {}), ...(estimated ? { estimated } : {}) }))
    checks.push(JSON.stringify({ conditions: (step.checks ?? []).map(conditionOf), pointer: null }))
  }
  return { ok: true, kind: 'many', many, checks, asks: `send ${String(many.length)} transactions, one after another` }
}

/** The transaction of a plain Ether transfer as a `signTransaction` call, the nonce the place the browser took; `prepare` fills what it leaves open. Any other move, and one with no place, is refused. */
function buildTransfer (move, from, place) {
  if (!isRecord(move) || move.kind !== 'transfer' || move.asset !== 'ETH' || !isRecord(from) || parseAddress(move.to) === null || typeof move.amount !== 'string' || !/^\d{1,40}$/.test(move.amount) || !Number.isSafeInteger(place)) return { ok: false }
  const transaction = { from: from.address, to: move.to, value: `0x${BigInt(move.amount).toString(16)}`, nonce: place }
  return { ok: true, operation: JSON.stringify({ name: 'signTransaction', args: [transaction] }) }
}

/** A call that is not a signature, or undefined for one that signs. */
async function otherOperation (context, call, from) {
  if (call.name === 'getAddresses') return answer([from.address])
  if (call.name === 'chainId') return answer(Number(await chainOf(context)))
  if (Object.hasOwn(RECORD_CALLS, call.name)) {
    const [kind, none] = RECORD_CALLS[call.name]
    const [id] = call.args
    return typeof id === 'string' && id.length <= 128 ? { ok: true, kind: 'record', record: { do: kind, id } } : answer(none)
  }
  return call.name === 'sendSeries' ? await seriesOf(context, call.args[0], from) : undefined
}

const ASKS = { signMessage: 'sign a message', signTypedData: 'sign typed data', signTransaction: 'sign a transaction' }

window.orivonIntegration.provide('CRYPTO_RULES_0_2', {
  page: (context, coin, door, event, held) => window.fixturePage?.ethereum === undefined
    ? { do: 'fail', error: JSON.stringify({ code: -32603, message: 'Internal error' }) }
    : window.fixturePage.ethereum(context, coin, door, event, held),

  addressFromKey: (_context, coin, publicKey) => {
    state.calls.addressFromKey += 1
    if (coin !== COIN) return null
    const address = addressOfKey(publicKey)
    if (address === null) return null
    if (state.behaviour.wrongAddress) address[19] ^= 1
    return checksum(address)
  },

  // The group `money` is provided whole or not at all. Of it this fixture judges a recipient, builds an Ether transfer and names the place of a transaction; it answers the rest as a coin with nothing to report.
  // An account of this coin is judged and written its one way; any other text is left to the browser to read as a name.
  recipient: (_context, coin, _asset, text) => {
    const bytes = coin === COIN ? parseAddress(text) : null
    return bytes === null ? { ok: false } : { ok: true, address: checksum(bytes) }
  },
  holdings: () => [],
  cost: () => ({ ok: false }),
  build: (_context, coin, move, from, place) => coin === COIN ? buildTransfer(move, from, place) : { ok: false },
  look: () => ({ state: 'none', proven: false }),

  // A transaction's place in line is its nonce; any other call has none.
  place: async (context, coin, text, from) => {
    const call = operationOf(text)
    if (coin !== COIN || call === undefined || call.name !== 'signTransaction') return null
    const chain = await chainOf(context)
    const count = await readChain(context, 'getTransactionCount', [from.address, 'latest'])
    const given = whole(call.args[0]?.nonce, Number.MAX_SAFE_INTEGER)
    return { key: `eip155:${chain}`, next: Number.isSafeInteger(count) && count >= 0 ? count : refuse('unavailable'), ...(given === undefined ? {} : { given }) }
  },

  prepare: async (context, coin, text, from, _keys = null, about = null) => {
    state.calls.prepare += 1
    const call = atPlace(operationOf(text), about?.place)
    if (coin !== COIN || call === undefined || !isRecord(from) || typeof from.path !== 'string' || typeof from.scheme !== 'string' || typeof from.address !== 'string') return refused('bad-arguments')
    state.prepared.push(call.name)
    try {
      if (about === null) return await prepareOperation(context, call, from)
      const other = await otherOperation(context, call, from)
      if (other !== undefined) return other
      const prepared = await prepareOperation(context, call, from)
      return { ...prepared, kind: 'sign', asks: ASKS[call.name], keys: [{ scheme: from.scheme, path: from.path }] }
    } catch (error) {
      return error instanceof Refusal ? refused(error.reason) : refused('failed')
    }
  },

  read: (_context, coin, request, _keys = null, about = null) => {
    state.calls.read += 1
    const payload = request?.payload
    if (coin !== COIN || !(payload instanceof Uint8Array) || payload.length === 0) return refused('bad-arguments')
    if (state.behaviour.noFacts) return refused('unavailable')
    try {
      const facts = factsOf(payload)
      const conditions = conditionsOf(about?.checks)
      return facts === null ? refused('bad-arguments') : { ok: true, facts: { ...facts, chips: state.behaviour.chips ? DANGERS : [] }, ...(about === null ? {} : { risk: 5 }), ...(conditions.length === 0 ? {} : { conditions }) }
    } catch {
      return refused('bad-arguments')
    }
  },

  readMany: (_context, coin, requests, _keys, _about, soFar) => {
    if (coin !== COIN || !Array.isArray(requests) || requests.length === 0) return refused('bad-arguments')
    const before = typeof soFar === 'string' ? JSON.parse(soFar) : { steps: 0, chain: '', first: 0 }
    const facts = requests.map((request) => factsOf(request.payload))
    if (facts.some((each) => each === null || each.headline !== 'Send a transaction')) return refused('bad-arguments')
    const steps = before.steps + facts.length
    const chain = before.chain === '' ? facts[0].rows[0].value : before.chain
    const first = before.steps === 0 ? Number(facts[0].rows[1].value) : before.first
    return {
      ok: true,
      facts: { headline: `Send ${String(steps)} transactions in a row`, rows: [{ label: 'Chain', value: chain }, { label: 'Steps', value: String(steps) }, { label: 'Nonces', value: steps === 1 ? String(first) : `${String(first)} to ${String(first + steps - 1)}` }], chips: [] },
      risk: 5,
      network: { title: 'Ethereum', coin: 'ETH' },
      soFar: JSON.stringify({ steps, chain, first })
    }
  },

  finish: (_context, coin, text, carry, signature, keys) => {
    state.calls.finish += 1
    const call = operationOf(text)
    if (coin !== COIN || call === undefined) return refused('bad-arguments')
    state.lastKeys = Array.isArray(keys) ? keys.length : 0
    try {
      const digest = digestOf(call, carry)
      if (digest !== null && state.lastKeys > 0 && !keys.some((key) => signedBy(digest, signature, key.publicKey))) return refused('bad-signature')
      return { ok: true, result: finishOperation(call, carry, signature) }
    } catch (error) {
      return error instanceof Refusal ? refused(error.reason) : refused('failed')
    }
  }
})
