// The hidden host of the fixture Crypto `Test Bitcoin`. It answers CRYPTO_RULES_0_2 for BTC_0_1 as the browser's own Bitcoin Crypto does: the native segwit or taproot address of a public key, the
// request an Account signs (the PSBT a page sent, or the frame of a message: the address, a line feed, the message), the facts the person reads of that request, and the answer built from the
// Account's: the signed PSBT with the transaction its signatures make, or the signature of a message. It holds no key and reads no chain; what `prepare` hands to `finish` is the PSBT asked.
// `window.cryptoState()` counts what it was asked (`calls`), lists the calls `prepare` was handed (`prepared`) and the behaviours now on (`behaviour`).
// `window.cryptoBehaviour(change)` makes it dishonest (`wrongAddress`, `otherPath`, `extraField`), unable to read (`noFacts`), or makes `read` answer four danger chips (`chips`);
// `window.cryptoDefaults` (written by `site.mjs`) is how it starts.
//
// Asked with an `about` (as the one provider of the crypto codes asks), it answers `getAddresses` and `getAddressLists` itself, names the keys of its receive and change outputs with the
// request to sign, says a risk with each reading, and refuses with `bad-signature` an answer that is not the payment asked, signed by a key it was handed. Asked without one, it answers as
// the wallet asks today. `window.fixturePage` (handed in by a spec) answers the pages of the Bitcoin provider and of `window.webln` as the browser's own Crypto of the code does.
const COIN = 'BTC_0_1'
const HRP = { mainnet: 'bc', testnet: 'tb', regtest: 'bcrt' }
const NETWORKS = Object.keys(HRP)
const PSBT = 'btc-psbt'
const MESSAGE = 'btc-bip322'
const MAX_PSBT = 262_144
const MAX_MESSAGE = 65_536
const MAX_TEXT = 262_144
const MAX_OUTPUTS = 40
const PATH = /^m\/(84|86)'\/([01])'\/\d+'\/[01]\/\d+$/

const { addressOfScript, amountOfInput, bytesOfHex, concat, finalTransaction, hex, parsePsbt, scriptOfKey, witnessOfInput } = window.fixtureBitcoin
const state = { calls: { addressFromKey: 0, prepare: 0, read: 0, finish: 0 }, prepared: [], behaviour: { wrongAddress: false, otherPath: false, extraField: false, noFacts: false, chips: false, ...(window.cryptoDefaults ?? {}) } }
window.cryptoState = () => state
window.cryptoBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }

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
const operationOf = (text) => {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return undefined
  let call
  try { call = decodePlain(text) } catch { return undefined }
  return isRecord(call) && typeof call.name === 'string' && Array.isArray(call.args) ? call : undefined
}

/** The kind a path's purpose names (BIP-84 native segwit, BIP-86 taproot) and the coin type, or null for a path that is neither. */
function partsOfPath (path) {
  const found = typeof path === 'string' ? PATH.exec(path) : null
  return found === null ? null : { kind: found[1] === '84' ? 'p2wpkh' : 'p2tr', coin: Number(found[2]) }
}
/** `p2wpkh`, `p2tr`, or either with `-testnet` or `-regtest`, as an Address list names its format. */
function parseFormat (text) {
  const [kind, network, ...extra] = String(text).split('-')
  if ((kind !== 'p2wpkh' && kind !== 'p2tr') || extra.length > 0) return null
  if (network === undefined) return { kind, network: 'mainnet' }
  return network === 'testnet' || network === 'regtest' ? { kind, network } : null
}
const coinOf = (network) => network === 'mainnet' ? 0 : 1

/** The address of `publicKey` at `path`, in `format` when one is named, or null when the key or the request does not fit. */
function addressOf (publicKey, path, format) {
  const parts = partsOfPath(path)
  if (parts === null) return null
  let network = parts.coin === 0 ? 'mainnet' : 'testnet'
  if (format !== null && format !== undefined) {
    const named = parseFormat(format)
    if (named === null || named.kind !== parts.kind || coinOf(named.network) !== parts.coin) return null
    network = named.network
  }
  const script = scriptOfKey(publicKey, parts.kind)
  return script === null ? null : addressOfScript(script, network)
}

/** The network an address of the chosen key is on, with the path agreeing with the address, or null. */
function networkOf (from) {
  const parts = partsOfPath(from.path)
  if (parts === null || typeof from.address !== 'string') return null
  const network = NETWORKS.find((name) => from.address.startsWith(`${HRP[name]}1${parts.kind === 'p2wpkh' ? 'q' : 'p'}`))
  return network !== undefined && coinOf(network) === parts.coin ? network : null
}

/** The scripts the keys the Account gave pay to, each of the kind its own path's purpose names, as hex. */
function ownScripts (keys) {
  const scripts = new Set()
  for (const { path, publicKey } of Array.isArray(keys) ? keys : []) {
    const parts = partsOfPath(path)
    const script = parts === null ? null : scriptOfKey(publicKey, parts.kind)
    if (script !== null) scripts.add(hex(script))
  }
  return scripts
}

const messageFrame = (address, message) => concat(new TextEncoder().encode(address), Uint8Array.of(10), message)
function readFrame (payload) {
  const split = payload.indexOf(10)
  if (split < 1) return null
  try { return { address: new TextDecoder('utf-8', { fatal: true }).decode(payload.slice(0, split)), message: new TextDecoder('utf-8', { fatal: true }).decode(payload.slice(split + 1)) } } catch { return null }
}

function prepareOperation (call, from) {
  const network = networkOf(from)
  if (network === null) return refused('bad-arguments')
  const context = { chain: 'bitcoin', network }
  const [argument] = call.args
  if (call.args.length !== 1) return refused('bad-arguments')
  let payload
  let payloadType
  let carry
  if (call.name === 'signTransaction') {
    if (!(argument instanceof Uint8Array) || argument.length > MAX_PSBT || parsePsbt(argument) === null) return refused('bad-arguments')
    payload = argument
    payloadType = PSBT
    carry = hex(argument)
  } else if (call.name === 'signMessage') {
    const bytes = typeof argument === 'string' ? new TextEncoder().encode(argument) : null
    if (bytes === null || bytes.length > MAX_MESSAGE) return refused('bad-arguments')
    payload = messageFrame(from.address, bytes)
    payloadType = MESSAGE
  } else {
    return refused('unsupported-operation')
  }
  const reply = { ok: true, request: { scheme: from.scheme, path: state.behaviour.otherPath ? "m/84'/0'/9'/0/0" : from.path, payloadType, payload, context }, ...(carry === undefined ? {} : { carry }) }
  return state.behaviour.extraField ? { ...reply, facts: [{ label: 'Pay', value: '0' }] } : reply
}

/** The reading of a payload: what the person is shown as this Crypto's own words, in a headline and rows of a label and a value. */
function factsOf (request, keys) {
  if (request.payloadType === MESSAGE) {
    const frame = readFrame(request.payload)
    return frame === null ? null : { headline: 'Sign a message', rows: [{ label: 'Address', value: frame.address }, { label: 'Message', value: frame.message.slice(0, 200) }] }
  }
  const psbt = request.payloadType === PSBT ? parsePsbt(request.payload) : null
  if (psbt === null) return null
  const network = NETWORKS.includes(request.context?.network) ? request.context.network : 'mainnet'
  const own = ownScripts(keys)
  const rows = []
  let paid = 0n
  let total = 0n
  psbt.transaction.outputs.slice(0, MAX_OUTPUTS).forEach((output) => {
    const mine = own.has(hex(output.script))
    if (!mine) paid += output.amount
    rows.push({ label: mine ? 'Back to you' : 'Pays', value: `${output.amount.toString()} sats to ${addressOfScript(output.script, network) ?? `script ${hex(output.script)}`}` })
  })
  for (const output of psbt.transaction.outputs) total += output.amount
  const amounts = psbt.inputs.map(amountOfInput)
  if (amounts.every((amount) => amount !== null)) {
    const fee = amounts.reduce((sum, amount) => sum + amount, 0n) - total
    if (fee >= 0n) rows.push({ label: 'Fee', value: `${fee.toString()} sats` })
  }
  return { headline: `Send ${paid.toString()} sats`, rows }
}

/** Four cautions, every one a danger: the most a sheet has slots for. */
const DANGERS = [1, 2, 3, 4].map((number) => ({ kind: 'danger', text: `Test Bitcoin warns ${String(number)}` }))

const answerValue = (value) => ({ ok: true, kind: 'answer', value: JSON.stringify(value) })

/** The keys of the receive and change outputs at the path's index, and the key the request is signed with. */
function keyAsksOf (from) {
  const found = /^(m\/(?:84|86)'\/[01]'\/\d+')\/[01]\/(\d+)$/.exec(from.path)
  return found === null ? [{ scheme: from.scheme, path: from.path }] : [0, 1].map((chain) => ({ scheme: from.scheme, path: `${found[1]}/${String(chain)}/${found[2]}` }))
}

function otherOperation (call, from, about) {
  if (call.name === 'getAddresses') return answerValue([from.address])
  if (call.name === 'getAddressLists') return answerValue((about.lists ?? []).map(({ id, label, format }, at) => ({ id, label, ...(format === undefined ? {} : { format }), isDefault: at === 0 })))
  return undefined
}

function finishOperation (call, carry, signature, keys) {
  if (!(signature instanceof Uint8Array) || signature.length === 0) return refused('failed')
  if (call.name === 'signMessage') return { ok: true, result: JSON.stringify(btoa(String.fromCharCode(...signature))) }
  if (call.name !== 'signTransaction') return refused('unsupported-operation')
  const asked = typeof carry === 'string' ? parsePsbt(bytesOfHex(carry)) : null
  const answered = parsePsbt(signature)
  // The answer is the payment that was asked, signed: the same transaction, with a signature of a key the Account gave on at least one of its inputs.
  const own = (Array.isArray(keys) ? keys : []).map((key) => hex(key.publicKey))
  if (asked === null || own.length === 0) return refused('failed')
  if (answered === null || hex(answered.raw) !== hex(asked.raw) || !answered.inputs.some((entries) => witnessOfInput(entries, own) !== null)) return refused('bad-signature')
  const final = finalTransaction(answered, own)
  return { ok: true, result: JSON.stringify({ psbt: { $bytes: hex(signature) }, txHex: final === null ? null : hex(final) }) }
}

window.orivonIntegration.provide('CRYPTO_RULES_0_2', {
  page: (context, coin, door, event, held) => window.fixturePage?.bitcoin === undefined
    ? { do: 'fail', error: JSON.stringify({ code: -32603, message: 'Internal error' }) }
    : window.fixturePage.bitcoin(context, coin, door, event, held),

  addressFromKey: (_context, coin, publicKey, path, format) => {
    state.calls.addressFromKey += 1
    if (coin !== COIN) return null
    const address = addressOf(publicKey, path, format)
    if (address === null || !state.behaviour.wrongAddress) return address
    // One character of the data part changed, so the spelling is no longer the key's.
    return `${address.slice(0, -2)}${address.at(-2) === 'q' ? 'p' : 'q'}${address.at(-1)}`
  },

  prepare: (_context, coin, text, from, _keys = null, about = null) => {
    state.calls.prepare += 1
    const call = operationOf(text)
    if (coin !== COIN || call === undefined || !isRecord(from) || typeof from.path !== 'string' || typeof from.scheme !== 'string' || typeof from.address !== 'string') return refused('bad-arguments')
    state.prepared.push(call.name)
    if (about === null) return prepareOperation(call, from)
    const other = otherOperation(call, from, about)
    if (other !== undefined) return other
    const prepared = prepareOperation(call, from)
    if (!prepared.ok) return prepared
    return { ...prepared, kind: 'sign', asks: call.name === 'signMessage' ? 'sign a message' : 'sign a Bitcoin payment', confirm: 'Sign', keys: keyAsksOf(from) }
  },

  read: (_context, coin, request, keys, about = null) => {
    state.calls.read += 1
    if (coin !== COIN || !isRecord(request) || !(request.payload instanceof Uint8Array) || request.payload.length === 0) return refused('bad-arguments')
    if (state.behaviour.noFacts) return refused('unavailable')
    const facts = factsOf(request, keys)
    return facts === null ? refused('bad-arguments') : { ok: true, facts: { ...facts, chips: state.behaviour.chips ? DANGERS : [] }, ...(about === null ? {} : { risk: 5 }) }
  },

  finish: (_context, coin, text, carry, signature, keys) => {
    state.calls.finish += 1
    const call = operationOf(text)
    if (coin !== COIN || call === undefined) return refused('bad-arguments')
    return finishOperation(call, carry, signature, keys)
  }
})
