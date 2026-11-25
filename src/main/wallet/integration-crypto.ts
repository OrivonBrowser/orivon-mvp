// An installed Crypto as the wallet knows a Crypto: every member forwards over the integration channel (`CRYPTO_RULES_0_1`, called by the
// wallet alone) and every answer is checked before it is believed. The Crypto answers a request and a result, nothing else: it has no field
// for the facts the person is shown (they are decoded from the payload by Orivon's own decoder of the code), its request names the key
// and the scheme the wallet sent and no others, and the address it spells is held to the browser's own spelling of the code.
// A call that cannot be answered is `unavailable`; an answer that breaks a rule is refused and counted against the Crypto.
import type { StandardCode } from '../../contracts/index.js'
import { MAX_SIGN_PAYLOAD_BYTES } from '../../protocols/account-signer/protocol.js'
import type { SignRequest } from '../../wallet/account.js'
import type { CryptoProvider, CryptoRefusal, CryptoRequires, FinishResult, PlainValue, PrepareResult } from '../../wallet/crypto.js'
import { keyListMatches, parsePath } from '../../wallet/key-list.js'
import { decodePlain, encodePlain } from '../../wallet/plain-wire.js'
import { isOfficialPayloadType, payloadTypeFits } from '../../wallet/sign-payloads/by-code.js'
import { isPayloadType } from '../../wallet/sign-payloads/index.js'
import { CRYPTO_REQUIRES } from './builtins.js'

/** The code the wallet asks a Crypto through. */
export { CRYPTO_RULES_CODE } from '../../integrations/dependency-graph.js'

/** Makes one call of `CRYPTO_RULES_0_1` to this Crypto's integration; resolves its answer, rejects when it could not answer. */
export type CryptoCall = (fn: string, args: readonly unknown[]) => Promise<unknown>

export interface IntegrationCryptoDeps {
  readonly code: StandardCode
  /** What the browser's own Crypto of the code needs: an installed Crypto of the code asks for the same keys. */
  readonly requires: CryptoRequires
  /** The browser's own Crypto of the code, which decides how an address is spelled. */
  readonly builtin: Pick<CryptoProvider, 'addressFromKey'>
  readonly call: CryptoCall
  /** The keys whose address the Crypto already spelled as the browser does, so a key is asked once; the caller bounds and keeps it. */
  readonly verified?: Set<string>
  /** Counts against the integration; the reason is a fixed word of this file, never taken from an answer. */
  readonly strike: (reason: string) => void
}

/** Longest text a call or an answer carries: the standard's own bound. */
export const MAX_RULES_TEXT = 262_144
const MAX_VERIFIED = 1_024
const WORD = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,63}$/
const REFUSALS: readonly string[] = ['unsupported-operation', 'bad-arguments', 'unavailable', 'failed']
const REQUEST_FIELDS: readonly string[] = ['scheme', 'path', 'payloadType', 'payload', 'context']
const CONTEXT_FIELDS: readonly string[] = ['chain', 'network']

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const isRefusal = (value: unknown): value is CryptoRefusal => typeof value === 'string' && REFUSALS.includes(value)
const onlyKeys = (value: Record<string, unknown>, allowed: readonly string[]): boolean => Object.keys(value).every((key) => allowed.includes(key))
const isWord = (value: unknown): value is string => typeof value === 'string' && WORD.test(value)

/** The request of an answer, or undefined when it is anything but the fields the standard names, for the key and scheme the wallet sent and a payload type the code allows. */
function requestOf (value: unknown, code: string, from: { readonly path: string, readonly scheme: string }): SignRequest | undefined {
  const request = record(value)
  if (request === undefined || !onlyKeys(request, REQUEST_FIELDS)) return undefined
  const { scheme, path, payloadType, payload } = request
  if (scheme !== from.scheme || path !== from.path) return undefined
  if (typeof payloadType !== 'string' || !payloadTypeFits(code, payloadType)) return undefined
  if (!(payload instanceof Uint8Array) || payload.length === 0 || payload.length > MAX_SIGN_PAYLOAD_BYTES) return undefined
  const asked = request['context'] === undefined ? {} : record(request['context'])
  if (asked === undefined || !onlyKeys(asked, CONTEXT_FIELDS) || Object.values(asked).some((word) => !isWord(word))) return undefined
  const context = { ...(asked['chain'] === undefined ? {} : { chain: asked['chain'] as string }), ...(asked['network'] === undefined ? {} : { network: asked['network'] as string }) }
  return { scheme: from.scheme, path: from.path, payloadType, payload: payload.slice(), context }
}

/** Every path under a coin of Orivon's own: the subtrees its Cryptos ask an Account for, which hold every address its Address lists derive and the keys of its swap refunds, and the ones they hold back. */
const OFFICIAL_KEY_LISTS: readonly string[] = Object.values(CRYPTO_REQUIRES).flatMap((requires) => [...requires.keyList, ...(requires.reserved ?? [])])

/**
 * Why a request that a coin a site defines built may not go to an Account, in words the person can be shown, or undefined when it may. The site
 * wrote the coin and the code that decodes what the person is shown, so it must not be able to ask for the one signature that moves an official
 * coin: no payload type a coin of Orivon builds, and no key under a coin of Orivon's. What is left is a digest, which an Account signs without reading.
 */
export function communityRequestRefusal (request: { readonly payloadType: string, readonly path: string }): string | undefined {
  const { payloadType, path } = request
  if (!isPayloadType(payloadType)) return `A coin a site defines cannot ask for a ${payloadType} signature: Orivon has no way to sign it.`
  if (isOfficialPayloadType(payloadType)) return `A coin a site defines cannot ask for a ${payloadType} signature: only Orivon's own support for that coin builds it.`
  if (parsePath(path) === null || path === 'm') return `A coin a site defines cannot sign at ${path}: that is not a key path.`
  if (keyListMatches(OFFICIAL_KEY_LISTS, path)) return `A coin a site defines cannot sign at ${path}: that key belongs to a coin Orivon supports itself.`
  return undefined
}

export function createIntegrationCrypto (deps: IntegrationCryptoDeps): CryptoProvider {
  const { code } = deps

  async function ask (fn: string, args: readonly unknown[]): Promise<unknown> {
    try {
      return await deps.call(fn, args)
    } catch {
      return undefined
    }
  }

  const broke = (reason: string): { readonly ok: false, readonly reason: CryptoRefusal } => {
    deps.strike(reason)
    return refused('failed')
  }

  /** What a refusal of the Crypto says: its own reason when it is one of the four, else a failure. */
  const reasonOf = (reply: Record<string, unknown>): { readonly ok: false, readonly reason: CryptoRefusal } => refused(isRefusal(reply['reason']) ? reply['reason'] : 'failed')

  return {
    code,
    requires: deps.requires,

    async addressFromKey (publicKey, request) {
      // The browser's own spelling decides: a key it cannot spell is spelled by nobody, and an installed Crypto cannot give a site an address the browser would not.
      const own = await deps.builtin.addressFromKey(publicKey, request)
      if (own === null) return null
      const seen = `${Array.from(publicKey, (byte) => byte.toString(16).padStart(2, '0')).join('')}\n${request.path}\n${request.format ?? ''}`
      if (deps.verified?.has(seen) === true) return own
      const reply = await ask('addressFromKey', [code, publicKey, request.path, request.format ?? null])
      if (reply === undefined) return null
      if (reply !== own) {
        deps.strike('answered an address other than the one the coin\'s rules spell')
        return null
      }
      if (deps.verified !== undefined && deps.verified.size < MAX_VERIFIED) deps.verified.add(seen)
      return own
    },

    async prepare (operation, from): Promise<PrepareResult> {
      const text = encodePlain({ name: operation.name, args: operation.args }, MAX_RULES_TEXT)
      if (text === null) return refused('bad-arguments')
      const reply = record(await ask('prepare', [code, text, { path: from.path, scheme: from.scheme, address: from.address }]))
      if (reply === undefined) return refused('unavailable')
      if (reply['ok'] !== true) return reasonOf(reply)
      if (!onlyKeys(reply, ['ok', 'request', 'carry'])) return broke('answered a field the request does not have')
      const request = requestOf(reply['request'], code, from)
      if (request === undefined) return broke('answered a request that is not the one the standard allows for the key it was sent')
      const carry = reply['carry']
      if (carry !== undefined && (typeof carry !== 'string' || carry.length > MAX_RULES_TEXT)) return broke('answered a carry that is not text')
      return { ok: true, request, ...(carry === undefined ? {} : { carry }) }
    },

    async finish (operation, carry, signature): Promise<FinishResult> {
      const text = encodePlain({ name: operation.name, args: operation.args }, MAX_RULES_TEXT)
      if (text === null) return refused('bad-arguments')
      if (carry !== undefined && typeof carry !== 'string') return refused('bad-arguments')
      const reply = record(await ask('finish', [code, text, carry ?? null, signature]))
      if (reply === undefined) return refused('unavailable')
      if (reply['ok'] !== true) return reasonOf(reply)
      if (!onlyKeys(reply, ['ok', 'result'])) return broke('answered a field the result does not have')
      const result: PlainValue | undefined = decodePlain(reply['result'], MAX_RULES_TEXT)
      if (result === undefined) return broke('answered a result that is not plain data')
      return { ok: true, result }
    }
  }
}
