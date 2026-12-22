// What the Nostr Crypto answers to `CRYPTO_RULES_0_2` in its host: the address of a public key, what each call of NOSTR_0_1 asks of an Account (`ask.ts`), the facts and the risk of that request, and
// the answer built from the Account's result. Only the browser's wallet calls these, and it asks the person before any signature; the Crypto holds no key and keeps nothing between calls but what
// `prepare` hands back to `finish`. A caller that hands no `about` is answered for `signEvent` alone, with no risk and no cautions. A refusal is one of the fixed words of the standard.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import type { CryptoOperation, CryptoRefusal, PlainValue } from '../../../wallet/crypto.js'
import { NOSTR_CODE } from '../../../wallet/nostr/nostr-code.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { createNostrAsk } from './ask.js'
import { createNostrCrypto } from './crypto.js'
import { nostrFacts } from './facts.js'
import { finishCipher, isCipherCall } from './finish.js'
import { createNostrPage } from './page/nostr.js'
import { nostrRisk } from './risk.js'

/** The longest text a call or an answer carries: the standard's own bound. */
const MAX_TEXT = 262_144
const MAX_PAYLOAD = 262_144

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

/** The call of NOSTR_0_1 as the wallet wrote it, or undefined for text that is not a name and its arguments. */
function operationOf (text: unknown): CryptoOperation | undefined {
  if (typeof text !== 'string') return undefined
  const read = record(decodePlain(text, MAX_TEXT))
  return read !== undefined && typeof read['name'] === 'string' && Array.isArray(read['args']) ? { name: read['name'], args: read['args'] as readonly PlainValue[] } : undefined
}

/** The functions of `CRYPTO_RULES_0_2` for NOSTR_0_1, as `OrivonIntegrationHost.provide` takes them. */
export function createNostrRules (): IntegrationImplementation {
  const crypto = createNostrCrypto()
  const ask = createNostrAsk()
  return {
    page: createNostrPage(),

    addressFromKey: async (_context: IntegrationCallContext, coin: unknown, publicKey: unknown, path: unknown) =>
      coin === NOSTR_CODE && publicKey instanceof Uint8Array && typeof path === 'string' ? await crypto.addressFromKey(publicKey, { path }) : null,

    prepare: async (_context: IntegrationCallContext, coin: unknown, text: unknown, from: unknown, _keys: unknown = null, about: unknown = null) => {
      const operation = operationOf(text)
      const source = record(from)
      if (coin !== NOSTR_CODE || operation === undefined || source === undefined || typeof source['path'] !== 'string' || typeof source['scheme'] !== 'string' || typeof source['address'] !== 'string') return refused('bad-arguments')
      if (about !== null && record(about) === undefined) return refused('bad-arguments')
      if (about === null && operation.name !== 'signEvent') return refused('unsupported-operation')
      const answered = await ask(operation, { accountId: 'host', path: source['path'], scheme: source['scheme'], address: source['address'] })
      if (!answered.ok) return refused(answered.reason)
      if (answered.kind === 'answer') {
        const value = encodePlain(answered.value, MAX_TEXT)
        return value === null ? refused('failed') : { ok: true, kind: 'answer', value }
      }
      if (answered.kind === 'cipher') return { ...answered, cipher: { ...answered.cipher }, request: { ...answered.request } }
      const carry = encodePlain(answered.carry, MAX_TEXT)
      if (carry === null) return refused('failed')
      return { ok: true, request: { ...answered.request }, carry, ...(about === null ? {} : { kind: 'sign', asks: answered.asks }) }
    },

    read: (_context: IntegrationCallContext, coin: unknown, request: unknown, _keys: unknown = null, about: unknown = null) => {
      const asked = record(request)
      const payload = asked?.['payload']
      if (coin !== NOSTR_CODE || !(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_PAYLOAD) return refused('bad-arguments')
      const facts = nostrFacts(payload, about !== null)
      if (facts === null) return refused('bad-arguments')
      if (about === null) return { ok: true, facts }
      const risk = nostrRisk(typeof asked?.['payloadType'] === 'string' ? asked['payloadType'] : '', payload)
      return risk === null ? refused('bad-arguments') : { ok: true, facts, risk }
    },

    finish: async (_context: IntegrationCallContext, coin: unknown, text: unknown, carry: unknown, signature: unknown) => {
      const operation = operationOf(text)
      if (coin !== NOSTR_CODE || operation === undefined || !(signature instanceof Uint8Array) || (carry !== null && typeof carry !== 'string')) return refused('bad-arguments')
      const finished = isCipherCall(operation) ? finishCipher(operation, signature) : await crypto.finish(operation, carry === null ? undefined : decodePlain(carry, MAX_TEXT), signature)
      if (!finished.ok) return refused(finished.reason)
      const result = encodePlain(finished.result, MAX_TEXT)
      return result === null ? refused('failed') : { ok: true, result }
    }
  }
}
