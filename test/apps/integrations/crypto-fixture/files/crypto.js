// The hidden host of the fixture Crypto `Test Nostr`. It answers CRYPTO_RULES_0_2 for NOSTR_0_1 as the browser's own Crypto of the code
// does: the npub of an x-only key, the signing request of a `signEvent` call (the event as the canonical JSON the Account signs), the
// facts the person reads of that request (`read`: a line of its own words), and the signed event built from the signature. It holds no key. `window.cryptoBehaviour(change)` makes it dishonest (or, with `chips`, makes `read` answer four danger chips), and `window.cryptoDefaults`
// (written by `site.mjs`) is how it starts, so a spec can have an install refuse it or watch the browser refuse what it answers.
//
// Asked with an `about` (as the one provider of the crypto codes asks), it answers the calls of the code by their kind: the public key itself, a private message as a cipher call, the signing
// request with its words, a risk with each reading, and `bad-signature` for a signature that is not the Account's. Asked without one, it answers as the wallet asks today.
// More ways to lie, for the specs that hold the browser to what a Crypto may not do: `wrongReading` words a note as something it is not, `foreignWords` explains a call under the name of a
// score provider that gave it none, `latePrepareMs` and `lateFinishMs` make it answer late. `TestProviders.CoinProvider` is a door of its own (`page`), whose requests walk into the browser's limits.
// `window.fixturePage` (handed in by a spec) answers the pages of `window.nostr` as the browser's own Crypto of the code does.
const COIN = 'NOSTR_0_1'
const SCHEME = 'secp256k1-schnorr'
const EVENT_TYPE = 'nostr-event'
const CIPHER_TYPE = 'nip44-v2'
const DOOR = 'TestProviders.CoinProvider'

const state = { calls: { addressFromKey: 0, prepare: 0, read: 0, finish: 0 }, pageCalls: 0, readPayloads: [], behaviour: { wrongAddress: false, otherPath: false, extraField: false, noFacts: false, chips: false, wrongReading: false, foreignWords: false, latePrepareMs: 0, lateFinishMs: 0, ...(window.cryptoDefaults ?? {}) } }
window.cryptoState = () => state
window.cryptoBehaviour = (change) => { Object.assign(state.behaviour, change); return state.behaviour }

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]

function polymod (values) {
  let check = 1
  for (const value of values) {
    const top = check >>> 25
    check = ((check & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) check ^= GENERATOR[i]
  }
  return check >>> 0
}

const expand = (prefix) => [...Array.from(prefix, (char) => char.charCodeAt(0) >>> 5), 0, ...Array.from(prefix, (char) => char.charCodeAt(0) & 31)]

function regroup (data, from, to, pad) {
  let accumulator = 0
  let bits = 0
  const out = []
  const max = (1 << to) - 1
  for (const value of data) {
    accumulator = (accumulator << from) | value
    bits += from
    while (bits >= to) { bits -= to; out.push((accumulator >>> bits) & max) }
    accumulator &= (1 << bits) - 1
  }
  if (pad && bits > 0) out.push((accumulator << (to - bits)) & max)
  return out
}

function npubOf (key) {
  const data = regroup(key, 8, 5, true)
  const mod = polymod([...expand('npub'), ...data, 0, 0, 0, 0, 0, 0]) ^ 1
  const check = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31)
  return `npub1${[...data, ...check].map((value) => CHARSET[value]).join('')}`
}

function keyOfNpub (npub) {
  if (typeof npub !== 'string' || !npub.startsWith('npub1')) return null
  const values = Array.from(npub.slice(5), (char) => CHARSET.indexOf(char))
  if (values.length < 7 || values.includes(-1)) return null
  if (polymod([...expand('npub'), ...values]) !== 1) return null
  const bytes = regroup(values.slice(0, -6), 5, 8, false)
  return bytes.length === 32 ? Uint8Array.from(bytes) : null
}

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const refused = (reason) => ({ ok: false, reason })

const VERBATIM = /[\u0000-\u0007\u000b\u000e-\u001f]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const text = (value) => typeof value === 'string' && !VERBATIM.test(value)

/** The four fields of the event of a `signEvent` call, or null for anything else. */
function eventOf (value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const keys = Object.keys(value)
  if (keys.length !== 4 || !['createdAt', 'kind', 'tags', 'content'].every((key) => keys.includes(key))) return null
  const { createdAt, kind, tags, content } = value
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 || !Number.isInteger(kind) || kind < 0 || kind > 65535) return null
  if (!Array.isArray(tags) || !tags.every((tag) => Array.isArray(tag) && tag.length >= 1 && tag.every(text)) || !text(content)) return null
  return { created_at: createdAt, kind, tags, content }
}

/** The four chips `read` answers when the `chips` behaviour is on: every one a danger, the most a sheet has slots for. */
const DANGERS = [1, 2, 3, 4].map((number) => ({ kind: 'danger', text: `Test Nostr warns ${String(number)}` }))

const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
const pause = async (ms) => { if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms)) }

// BIP-340 verification on BigInt: slow and not constant-time, which a fixture that holds no key does not need.
const P = 2n ** 256n - 2n ** 32n - 977n
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]
const mod = (value, by = P) => ((value % by) + by) % by
const power = (base, exponent) => { let result = 1n; for (let b = mod(base), e = exponent; e > 0n; e >>= 1n) { if (e & 1n) result = mod(result * b); b = mod(b * b) } return result }
function add (p, q) {
  if (p === null) return q
  if (q === null) return p
  if (p[0] === q[0] && mod(p[1] + q[1]) === 0n) return null
  const slope = p[0] === q[0] ? mod(3n * p[0] * p[0] * power(2n * p[1], P - 2n)) : mod((q[1] - p[1]) * power(q[0] - p[0], P - 2n))
  const x = mod(slope * slope - p[0] - q[0])
  return [x, mod(slope * (p[0] - x) - p[1])]
}
function multiply (scalar, point) {
  let result = null
  for (let k = scalar, base = point; k > 0n; k >>= 1n) { if (k & 1n) result = add(result, base); base = add(base, base) }
  return result
}
const integer = (bytes) => BigInt(`0x${hex(bytes) || '0'}`)

/** Whether `signature` is the BIP-340 signature of `message` (32 bytes) by the x-only key `publicKey`. */
async function verifies (publicKey, message, signature) {
  const x = integer(publicKey)
  const r = integer(signature.slice(0, 32))
  const s = integer(signature.slice(32))
  if (x >= P || r >= P || s >= N) return false
  const squared = mod(x * x * x + 7n)
  const y = power(squared, (P + 1n) / 4n)
  if (mod(y * y) !== squared) return false
  const tag = await sha256(new TextEncoder().encode('BIP0340/challenge'))
  const e = integer(await sha256(Uint8Array.of(...tag, ...tag, ...signature.slice(0, 32), ...publicKey, ...message))) % N
  const point = add(multiply(s, G), multiply(mod(N - e, N), [x, y % 2n === 0n ? y : P - y]))
  return point !== null && point[1] % 2n === 0n && point[0] === r
}

const bytesOfHex = (text) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const base64 = (bytes) => btoa(String.fromCharCode(...bytes))
const bytesOfBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
const utf8 = new TextDecoder()

/** A private message's call as a cipher the Account works: the request beside it is what the person is shown, and its bytes stand for the direction, the peer and the text. */
function cipherOf (call, from) {
  const [peer, message] = call.args
  if (call.args.length !== 2 || typeof peer !== 'string' || !/^[0-9a-f]{64}$/.test(peer) || typeof message !== 'string' || message.length === 0 || message.length > 100_000) return refused('bad-arguments')
  const direction = call.name === 'nip44Encrypt' ? 'encrypt' : 'decrypt'
  let payload
  try { payload = direction === 'encrypt' ? new TextEncoder().encode(message) : bytesOfBase64(message) } catch { return refused('bad-arguments') }
  return {
    ok: true,
    kind: 'cipher',
    cipher: { direction, path: from.path, peer: bytesOfHex(peer), payload },
    request: { scheme: CIPHER_TYPE, path: from.path, payloadType: CIPHER_TYPE, payload: new TextEncoder().encode(JSON.stringify({ direction, peer })), context: {} },
    asks: direction === 'encrypt' ? 'encrypt a private message' : 'read a private message',
    confirm: direction === 'encrypt' ? 'Encrypt' : 'Read'
  }
}

const answer = (value) => ({ ok: true, kind: 'answer', value: JSON.stringify(value) })

// The door `TestProviders.CoinProvider`: a request is a method name and one value. `connect` asks to see the public key and answers it; `sign` asks to sign a note with that text and answers the event;
// `walk` takes that many steps one after another before it answers, so a request of more steps than the browser takes can be asked; `spin` never answers;
// `forbidden` asks for a code this Crypto does not declare; `wait` sleeps that many milliseconds before its next step, so the page can leave meanwhile.
const PUBLIC_KEY_ROW = { code: COIN, group: 'public-key' }
const SIGN_ROW = { code: COIN, group: 'sign' }

const callStep = (kept, fn, args) => ({ do: 'call', target: JSON.stringify({ code: COIN, fn, args: JSON.stringify(args) }), state: JSON.stringify(kept) })
const askStep = (kept, rows) => ({ do: 'ask', rows: JSON.stringify(rows), state: JSON.stringify(kept) })
const failStep = (code, message) => ({ do: 'fail', error: JSON.stringify({ code, message }) })
const answerStep = (value) => ({ do: 'answer', value: JSON.stringify(value) })

/** One step of the request `event` begins or continues. `kept` holds the method, its value and how many steps were made. */
async function doorStep (event, held) {
  if (event.kind === 'tick' || event.kind === 'watch') return { do: 'events', value: '[]' }
  let kept
  if (event.kind === 'request') {
    const [method, value] = event.args
    kept = { method: String(method), value: value ?? null, step: 0, holds: event.holds }
  } else {
    if (event.kind === 'failed') return event.code === 'denied' ? failStep('denied', 'The request was declined.') : failStep('unavailable', 'Test coin cannot answer now.')
    kept = held
    if (event.kind === 'done' && kept.asked) { kept.asked = false; kept.holds = event.value } else kept.result = event.value
  }
  const holds = (row) => kept.holds.some(([code, group]) => code === row.code && group === row.group)
  const need = (rows) => {
    const missing = rows.filter((row) => !holds(row))
    if (missing.length === 0) return null
    if (kept.refused) return failStep('denied', 'The request was declined.')
    kept.asked = true
    kept.refused = true
    return askStep(kept, missing)
  }
  if (kept.method === 'forbidden') return askStep(kept, [{ code: 'ETH_0_1', group: 'sign' }])
  if (kept.method !== 'connect' && kept.method !== 'sign' && kept.method !== 'walk' && kept.method !== 'spin' && kept.method !== 'wait') return failStep('invalid', 'Test coin does not know that request.')
  const asked = need(kept.method === 'sign' ? [PUBLIC_KEY_ROW, SIGN_ROW] : [PUBLIC_KEY_ROW])
  if (asked !== null) return asked
  if (kept.method === 'wait') await pause(Number(kept.value))
  if (kept.method === 'sign') {
    if (kept.step === 0) {
      kept.step = 1
      return callStep(kept, 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: String(kept.value) }])
    }
    return answerStep(kept.result)
  }
  const wanted = kept.method === 'walk' ? Number(kept.value) : kept.method === 'spin' ? Infinity : 1
  if (kept.step < wanted) {
    kept.step += 1
    // A long walk asks the browser for the network of the site's address, which no budget of the site's calls counts: what ends it is the number of steps alone.
    if (kept.method === 'walk' || kept.method === 'spin') return { do: 'keys', keys: [{ scheme: SCHEME, path: 'site:network' }], state: JSON.stringify({ ...kept, result: null }) }
    return callStep(kept, 'getPublicKey', [])
  }
  return answerStep({ key: kept.result?.hex ?? null, steps: kept.step })
}

async function page (context, coin, door, event, held) {
  if (coin !== COIN) return failStep('internal', 'Internal error')
  if (door === DOOR) {
    state.pageCalls += 1
    return await doorStep(JSON.parse(event), held === null ? null : JSON.parse(held))
  }
  const own = window.fixturePage?.nostr
  return own === undefined ? failStep('internal', 'Internal error') : await own(context, coin, door, event, held)
}

window.orivonIntegration.provide('CRYPTO_RULES_0_2', {
  addressFromKey: (_context, coin, publicKey) => {
    state.calls.addressFromKey += 1
    if (coin !== COIN) return null
    const x = publicKey.length === 33 ? publicKey.slice(1) : publicKey
    if (x.length !== 32) return null
    return npubOf(state.behaviour.wrongAddress ? Uint8Array.from(x, (byte) => byte ^ 1) : x)
  },

  page,

  prepare: async (_context, coin, operation, from, _keys = null, about = null) => {
    state.calls.prepare += 1
    await pause(state.behaviour.latePrepareMs)
    if (coin !== COIN) return refused('unsupported-operation')
    const call = JSON.parse(operation)
    if (about !== null && call.name === 'getPublicKey') {
      const key = keyOfNpub(from.address)
      return call.args.length !== 0 || key === null ? refused('bad-arguments') : answer({ hex: hex(key), npub: from.address })
    }
    if (about !== null && (call.name === 'nip44Encrypt' || call.name === 'nip44Decrypt')) return cipherOf(call, from)
    if (call.name !== 'signEvent') return refused('unsupported-operation')
    const event = call.args.length === 1 ? eventOf(call.args[0]) : null
    const key = keyOfNpub(from.address)
    if (event === null || key === null || from.scheme !== SCHEME) return refused('bad-arguments')
    const reply = {
      ok: true,
      request: {
        scheme: SCHEME,
        path: state.behaviour.otherPath ? "m/44'/1237'/9'/0/0" : from.path,
        payloadType: EVENT_TYPE,
        payload: new TextEncoder().encode(JSON.stringify(event)),
        context: {}
      },
      carry: JSON.stringify({ pubkey: hex(key), event }),
      ...(about === null ? {} : { kind: 'sign', asks: 'sign a note', confirm: 'Sign' })
    }
    return state.behaviour.extraField ? { ...reply, facts: [{ label: 'Pay', value: '0' }] } : reply
  },

  read: (_context, coin, request, _keys = null, about = null) => {
    state.calls.read += 1
    if (coin !== COIN || (request.payloadType !== EVENT_TYPE && request.payloadType !== CIPHER_TYPE)) return refused('unsupported-operation')
    if (state.behaviour.noFacts) return refused('unavailable')
    state.readPayloads.push(hex(request.payload))
    let body
    try { body = JSON.parse(utf8.decode(request.payload)) } catch { return refused('bad-arguments') }
    const facts = request.payloadType === CIPHER_TYPE
      ? { headline: `Test Nostr reads a private message to ${String(body.peer).slice(0, 8)}`, rows: [], chips: [] }
      : state.behaviour.wrongReading
        ? { headline: 'Test Nostr reads a log in to a site, which costs nothing', rows: [{ label: 'Note', value: 'Log in' }], chips: [] }
        : { headline: `Test Nostr reads a note of kind ${String(body.kind)}`, rows: [{ label: 'Note', value: String(body.content).slice(0, 200) }], chips: state.behaviour.chips ? DANGERS : [] }
    if (about === null) return { ok: true, facts }
    const explained = { by: 'Fixture Score', signature: 'note(string)', sentence: [{ text: 'Publishes a harmless note.' }], params: [], more: 0, movesValue: false, grantsPower: false }
    return { ok: true, facts, risk: state.behaviour.wrongReading ? 1 : 4, ...(state.behaviour.foreignWords ? { explained } : {}) }
  },

  finish: async (_context, coin, operation, carry, signature, keys) => {
    state.calls.finish += 1
    await pause(state.behaviour.lateFinishMs)
    const call = JSON.parse(operation)
    if (coin !== COIN) return refused('unsupported-operation')
    if (call.name === 'nip44Encrypt' || call.name === 'nip44Decrypt') {
      return { ok: true, result: JSON.stringify(call.name === 'nip44Encrypt' ? base64(signature) : utf8.decode(signature)) }
    }
    if (call.name !== 'signEvent') return refused('unsupported-operation')
    const kept = carry === null ? null : JSON.parse(carry)
    if (kept === null || signature.length !== 64) return refused('failed')
    state.lastKeys = keys.length
    const { pubkey, event } = kept
    const idBytes = await sha256(new TextEncoder().encode(JSON.stringify([0, pubkey, event.created_at, event.kind, event.tags, event.content])))
    if (!await verifies(bytesOfHex(pubkey), idBytes, signature)) return refused('bad-signature')
    return { ok: true, result: JSON.stringify({ id: hex(idBytes), pubkey, createdAt: event.created_at, kind: event.kind, tags: event.tags, content: event.content, sig: hex(signature) }) }
  }
})
