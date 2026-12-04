// The hidden host of the fixture Crypto `Test Nostr`. It answers CRYPTO_RULES_0_2 for NOSTR_0_1 as the browser's own Crypto of the code
// does: the npub of an x-only key, the signing request of a `signEvent` call (the event as the canonical JSON the Account signs), the
// facts the person reads of that request (`read`: a line of its own words), and the signed event built from the signature. It holds no key. `window.cryptoBehaviour(change)` makes it dishonest (or, with `chips`, makes `read` answer four danger chips), and `window.cryptoDefaults`
// (written by `site.mjs`) is how it starts, so a spec can have an install refuse it or watch the browser refuse what it answers.
const COIN = 'NOSTR_0_1'
const SCHEME = 'secp256k1-schnorr'
const EVENT_TYPE = 'nostr-event'

const state = { calls: { addressFromKey: 0, prepare: 0, read: 0, finish: 0 }, behaviour: { wrongAddress: false, otherPath: false, extraField: false, noFacts: false, chips: false, ...(window.cryptoDefaults ?? {}) } }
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

window.orivonIntegration.provide('CRYPTO_RULES_0_2', {
  addressFromKey: (_context, coin, publicKey) => {
    state.calls.addressFromKey += 1
    if (coin !== COIN) return null
    const x = publicKey.length === 33 ? publicKey.slice(1) : publicKey
    if (x.length !== 32) return null
    return npubOf(state.behaviour.wrongAddress ? Uint8Array.from(x, (byte) => byte ^ 1) : x)
  },

  prepare: (_context, coin, operation, from) => {
    state.calls.prepare += 1
    if (coin !== COIN) return refused('unsupported-operation')
    const call = JSON.parse(operation)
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
      carry: JSON.stringify({ pubkey: hex(key), event })
    }
    return state.behaviour.extraField ? { ...reply, facts: [{ label: 'Pay', value: '0' }] } : reply
  },

  read: (_context, coin, request) => {
    state.calls.read += 1
    if (coin !== COIN || request.payloadType !== EVENT_TYPE) return refused('unsupported-operation')
    if (state.behaviour.noFacts) return refused('unavailable')
    let event
    try { event = JSON.parse(new TextDecoder().decode(request.payload)) } catch { return refused('bad-arguments') }
    return {
      ok: true,
      facts: {
        headline: `Test Nostr reads a note of kind ${String(event.kind)}`,
        rows: [{ label: 'Note', value: String(event.content).slice(0, 200) }],
        chips: state.behaviour.chips ? DANGERS : []
      }
    }
  },

  finish: async (_context, coin, operation, carry, signature, keys) => {
    state.calls.finish += 1
    if (coin !== COIN || JSON.parse(operation).name !== 'signEvent') return refused('unsupported-operation')
    const kept = carry === null ? null : JSON.parse(carry)
    if (kept === null || signature.length !== 64) return refused('failed')
    state.lastKeys = keys.length
    const { pubkey, event } = kept
    const id = hex(await sha256(new TextEncoder().encode(JSON.stringify([0, pubkey, event.created_at, event.kind, event.tags, event.content]))))
    return { ok: true, result: JSON.stringify({ id, pubkey, createdAt: event.created_at, kind: event.kind, tags: event.tags, content: event.content, sig: hex(signature) }) }
  }
})
