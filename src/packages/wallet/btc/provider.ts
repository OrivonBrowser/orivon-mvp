// What the Bitcoin Crypto answers to `CRYPTO_RULES_0_2` in its host: the address of a public key, the request an Account is to sign for one call of BTC_0_1, the facts the person reads of that
// request, and the answer built from the signature. Only the browser's wallet calls these, and it asks the person before any signature; the Crypto holds no key and keeps nothing between calls
// but what `prepare` hands back to `finish`. A refusal is one of the fixed words of the standard.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import type { AnsweredKey, CryptoOperation, CryptoRefusal, PlainValue } from '../../../wallet/crypto.js'
import { BTC_CODE } from '../../../wallet/btc/btc-code.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { createBtcCrypto } from './crypto.js'
import { btcFacts } from './facts.js'
import { createTransactionReader } from './net.js'
import { createBtcPage } from './page/index.js'

/** The longest text a call or an answer carries: the standard's own bound. */
const MAX_TEXT = 262_144
const MAX_PAYLOAD = 262_144
const MAX_KEYS = 64

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

/** The call of BTC_0_1 as the wallet wrote it, or undefined for text that is not a name and its arguments. */
function operationOf (text: unknown): CryptoOperation | undefined {
  if (typeof text !== 'string') return undefined
  const read = record(decodePlain(text, MAX_TEXT))
  return read !== undefined && typeof read['name'] === 'string' && Array.isArray(read['args']) ? { name: read['name'], args: read['args'] as readonly PlainValue[] } : undefined
}

/** The keys the wallet pinned for the request, as it sent them, or undefined for anything else. */
function keysOf (value: unknown): readonly AnsweredKey[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_KEYS) return undefined
  const keys: AnsweredKey[] = []
  for (const each of value as unknown[]) {
    const key = record(each)
    if (key === undefined || typeof key['scheme'] !== 'string' || typeof key['path'] !== 'string' || !(key['publicKey'] instanceof Uint8Array)) return undefined
    keys.push({ scheme: key['scheme'], path: key['path'], publicKey: key['publicKey'] })
  }
  return keys
}

export interface BtcRulesDeps {
  /** The reads of funding transactions, as `createTransactionReader` makes them; a test hands its own. */
  readonly reader?: ReturnType<typeof createTransactionReader>
}

/** The functions of `CRYPTO_RULES_0_2` for BTC_0_1, as `OrivonIntegrationHost.provide` takes them. */
export function createBtcRules (deps: BtcRulesDeps = {}): IntegrationImplementation {
  const reader = deps.reader ?? createTransactionReader()
  return {
    page: createBtcPage(),

    addressFromKey: async (_context: IntegrationCallContext, coin: unknown, publicKey: unknown, path: unknown, format: unknown) => {
      if (coin !== BTC_CODE || !(publicKey instanceof Uint8Array) || typeof path !== 'string' || (format !== null && typeof format !== 'string')) return null
      return await createBtcCrypto({ getTransaction: async () => null }).addressFromKey(publicKey, { path, ...(format === null ? {} : { format }) })
    },

    prepare: async (context: IntegrationCallContext, coin: unknown, text: unknown, from: unknown) => {
      const operation = operationOf(text)
      const source = record(from)
      if (coin !== BTC_CODE || operation === undefined || source === undefined || typeof source['path'] !== 'string' || typeof source['scheme'] !== 'string' || typeof source['address'] !== 'string') return refused('bad-arguments')
      const crypto = createBtcCrypto({ getTransaction: reader(context.use) })
      const prepared = await crypto.prepare(operation, { accountId: 'host', path: source['path'], scheme: source['scheme'], address: source['address'] })
      if (!prepared.ok) return refused(prepared.reason)
      const carry = prepared.carry === undefined ? undefined : encodePlain(prepared.carry, MAX_TEXT)
      if (carry === null) return refused('failed')
      return { ok: true, request: { ...prepared.request }, ...(carry === undefined ? {} : { carry }) }
    },

    read: (_context: IntegrationCallContext, coin: unknown, request: unknown, keys: unknown) => {
      const asked = record(request)
      const payload = asked?.['payload']
      const given = keys === undefined ? [] : keysOf(keys)
      if (coin !== BTC_CODE || !(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_PAYLOAD || given === undefined) return refused('bad-arguments')
      const network = record(asked?.['context'])?.['network']
      const facts = btcFacts(payload, typeof network === 'string' ? network : undefined, given)
      return facts === null ? refused('bad-arguments') : { ok: true, facts }
    },

    finish: async (_context: IntegrationCallContext, coin: unknown, text: unknown, carry: unknown, signature: unknown, keys: unknown) => {
      const operation = operationOf(text)
      const given = keysOf(keys)
      if (coin !== BTC_CODE || operation === undefined || given === undefined || !(signature instanceof Uint8Array) || (carry !== null && typeof carry !== 'string')) return refused('bad-arguments')
      const crypto = createBtcCrypto({ getTransaction: async () => { throw new Error('a signature is finished with no read of the chain') } })
      const finished = await crypto.finish(operation, carry === null ? undefined : decodePlain(carry, MAX_TEXT), signature, given)
      if (!finished.ok) return refused(finished.reason)
      const result = encodePlain(finished.result, MAX_TEXT)
      return result === null ? refused('failed') : { ok: true, result }
    }
  }
}
