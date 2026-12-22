// What the Ethereum Crypto answers to `CRYPTO_RULES_0_2` in its host: the address of a public key, the request an Account is to sign for one call of ETH_0_1, the facts the person reads
// of that request, and the answer built from the signature. Only the browser's wallet calls these, and it asks the person before any signature; the Crypto holds no key and keeps nothing between
// calls but what `prepare` hands back to `finish`. A refusal is one of the fixed words of the standard.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import type { CryptoOperation, CryptoRefusal, PlainValue } from '../../../wallet/crypto.js'
import { ETH_CODE, ethAddressFromKey } from '../../../wallet/eth/eth-code.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { createEthCrypto } from './crypto.js'
import { ethFacts } from './facts.js'
import { createChainReader } from './net.js'
import { createEthPage } from './page/ethereum.js'

/** The longest text a call or an answer carries: the standard's own bound. */
const MAX_TEXT = 262_144
const MAX_PAYLOAD = 262_144

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array) ? value as Record<string, unknown> : undefined

/** The call of ETH_0_1 as the wallet wrote it, or undefined for text that is not a name and its arguments. */
function operationOf (text: unknown): CryptoOperation | undefined {
  if (typeof text !== 'string') return undefined
  const read = record(decodePlain(text, MAX_TEXT))
  return read !== undefined && typeof read['name'] === 'string' && Array.isArray(read['args']) ? { name: read['name'], args: read['args'] as readonly PlainValue[] } : undefined
}

export interface EthRulesDeps {
  /** The reads of the chain, as `createChainReader` makes them; a test hands its own. */
  readonly reader?: ReturnType<typeof createChainReader>
}

/** The functions of `CRYPTO_RULES_0_2` for ETH_0_1, as `OrivonIntegrationHost.provide` takes them. */
export function createEthRules (deps: EthRulesDeps = {}): IntegrationImplementation {
  const reader = deps.reader ?? createChainReader()
  return {
    page: createEthPage(),

    addressFromKey: (_context: IntegrationCallContext, coin: unknown, publicKey: unknown) => coin === ETH_CODE && publicKey instanceof Uint8Array ? ethAddressFromKey(publicKey) : null,

    prepare: async (context: IntegrationCallContext, coin: unknown, text: unknown, from: unknown) => {
      const operation = operationOf(text)
      const source = record(from)
      if (coin !== ETH_CODE || operation === undefined || source === undefined || typeof source['path'] !== 'string' || typeof source['scheme'] !== 'string' || typeof source['address'] !== 'string') return refused('bad-arguments')
      const crypto = createEthCrypto({ net: reader(context.use) })
      const prepared = await crypto.prepare(operation, { accountId: 'host', path: source['path'], scheme: source['scheme'], address: source['address'] })
      if (!prepared.ok) return refused(prepared.reason)
      const carry = prepared.carry === undefined ? undefined : encodePlain(prepared.carry, MAX_TEXT)
      if (carry === null) return refused('failed')
      return { ok: true, request: { ...prepared.request }, ...(carry === undefined ? {} : { carry }) }
    },

    read: (_context: IntegrationCallContext, coin: unknown, request: unknown) => {
      const asked = record(request)
      const payload = asked?.['payload']
      if (coin !== ETH_CODE || !(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_PAYLOAD) return refused('bad-arguments')
      const facts = ethFacts(payload)
      return facts === null ? refused('bad-arguments') : { ok: true, facts }
    },

    finish: async (_context: IntegrationCallContext, coin: unknown, text: unknown, carry: unknown, signature: unknown) => {
      const operation = operationOf(text)
      if (coin !== ETH_CODE || operation === undefined || !(signature instanceof Uint8Array) || (carry !== null && typeof carry !== 'string')) return refused('bad-arguments')
      const crypto = createEthCrypto({ net: async () => { throw new Error('a signature is finished with no read of the chain') } })
      const finished = await crypto.finish(operation, carry === null ? undefined : decodePlain(carry, MAX_TEXT), signature)
      if (!finished.ok) return refused(finished.reason)
      const result = encodePlain(finished.result, MAX_TEXT)
      return result === null ? refused('failed') : { ok: true, result }
    }
  }
}
