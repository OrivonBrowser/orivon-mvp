// What the Bitcoin Crypto answers to `prepare` for each function of BTC_0_1, in the shapes `CRYPTO_RULES_0_2` names: a request for the Account to sign, an answer it gives with no Account, or the
// keys it needs before it can go on. It asks the wallet for keys by path, only paths of the person's Bitcoin subtrees, and keeps nothing between two calls: the wallet calls again with the keys
// it was given, and a key still missing then is one the Account gave none of, which is refused rather than asked for again. It signs nothing and holds nothing.
import type { AnsweredKey, CryptoOperation, CryptoRefusal, PlainValue, SigningSource } from '../../../wallet/crypto.js'
import type { SignRequest } from '../../../wallet/account.js'
import { buildCall } from '../../coin-lib/btc/btc-build-call.js'
import { networkOfSource } from '../../coin-lib/btc/btc-code.js'
import type { BtcNetwork } from '../../coin-lib/btc/btc-address.js'
import { swapRefundPath } from '../../coin-lib/btc/btc-format.js'
import { btcPath, ECDSA_SCHEME, parseBtcPath, schemeOfPurpose } from '../../coin-lib/btc/btc-paths.js'
import { namedOwnIndexes, namesUnsignedHashType } from '../../coin-lib/btc/own-inputs.js'
import { ownKeyAsks } from '../../coin-lib/btc/own-scripts.js'
import type { KeyAsk } from '../../coin-lib/btc/own-scripts.js'
import { HASH_TYPE_REFUSAL_WORDS } from '../../coin-lib/btc/psbt-inspect.js'
import { createSwapRefundCrypto } from '../../coin-lib/btc/swap-refund-call.js'
import { hex } from '@scure/base'
import { createBtcCrypto } from './crypto.js'
import { NO_KEY_WORDS } from './money/build.js'
import type { BtcCryptoDeps } from './crypto.js'
import { keyOf, ownedScripts } from './own.js'

/** What the browser says of the request's caller, as far as this Crypto reads it. */
export interface BtcAbout {
  readonly internal?: boolean
  /** The receive indexes the wallet took for the person's own receiving, which only the browser's own payments may spend. */
  readonly own?: readonly number[]
  readonly lists?: readonly { readonly id: string, readonly label: string, readonly format?: string }[]
}

export type Asked =
  | { readonly ok: false, readonly reason: CryptoRefusal, readonly words?: string }
  | { readonly ok: true, readonly kind: 'answer', readonly value: PlainValue }
  | { readonly ok: true, readonly kind: 'keys', readonly keys: readonly KeyAsk[] }
  | { readonly ok: true, readonly kind: 'sign', readonly request: SignRequest, readonly carry: PlainValue, readonly asks: string, readonly keys: readonly KeyAsk[] }

/** The most keys one call may name, the standard's bound; two are the request's own receive and change keys. */
const MAX_KEYS = 128
const MAX_OWN_ASKED = MAX_KEYS - 2
const MAX_INDEX = 0x7fffffff

const PAYMENT = 'sign a Bitcoin payment'
const MESSAGE = 'sign a message'
const LEAF = 'take back the coins of a Lightning payment that did not complete'

const refuse = (reason: CryptoRefusal): Asked => ({ ok: false, reason })
const noKey = (): Asked => ({ ok: false, reason: 'unavailable', words: NO_KEY_WORDS })
const answer = (value: PlainValue): Asked => ({ ok: true, kind: 'answer', value })
const needs = (keys: readonly KeyAsk[]): Asked => ({ ok: true, kind: 'keys', keys })
const isIndex = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_INDEX

/** The keys of `asks` not yet among `keys`. */
const missing = (keys: readonly AnsweredKey[], asks: readonly KeyAsk[]): KeyAsk[] => asks.filter((ask) => keyOf(keys, ask) === undefined)

export function createBtcAsk (deps: BtcCryptoDeps) {
  const crypto = createBtcCrypto(deps)

  /** A transaction over the person's own coins. The receive and change keys of the site's index come first; the extra indexes of the browser's payments only when a coin is at neither. */
  async function build (args: readonly PlainValue[], from: SigningSource, keys: readonly AnsweredKey[], about: BtcAbout, again: boolean): Promise<Asked> {
    const parts = parseBtcPath(from.path)
    if (parts === null) return refuse('bad-arguments')
    const scheme = schemeOfPurpose(parts.purpose)
    const pair: KeyAsk[] = ([0, 1] as const).map((chain) => ({ scheme, path: btcPath({ ...parts, chain }) }))
    if (missing(keys, pair).length > 0) return again ? noKey() : needs(pair)
    const own = (about.own ?? []).filter(isIndex).slice(0, MAX_OWN_ASKED)
    // The receive key of the site's own index is one of the pair, so it says nothing of whether the extra ones were asked for.
    const extra: KeyAsk[] = own.map((index) => ({ scheme, path: btcPath({ ...parts, chain: 0, index }) })).filter((each) => !pair.some((held) => held.path === each.path))
    // An Account that gives one of the extra keys and not another was asked for all of them: what it left out stays left out.
    const unasked = extra.length > 0 && missing(keys, extra).length === extra.length
    let wanted = false
    const publicKey = async (asked: string, path: string): Promise<Uint8Array | null> => {
      const found = keyOf(keys, { scheme: asked, path })
      if (found === undefined && unasked && extra.some((each) => each.path === path)) wanted = true
      return found ?? null
    }
    const built = await buildCall(args, from, { publicKey, getTransaction: deps.getTransaction, ...(own.length === 0 ? {} : { ownIndexes: own }) })
    if (wanted) return needs([...pair, ...extra])
    return built.ok ? answer(built.result) : refuse(built.reason)
  }

  async function payment (operation: CryptoOperation, from: SigningSource, keys: readonly AnsweredKey[], about: BtcAbout, network: BtcNetwork, again: boolean): Promise<Asked> {
    const made = await crypto.prepare(operation, from)
    if (!made.ok) return refuse(made.reason)
    const { payload, path } = made.request
    const named = namedOwnIndexes(payload, path, about.own ?? [])
    const parts = parseBtcPath(path)
    if (parts === null) return refuse('bad-arguments')
    const asks = ownKeyAsks(parts, named).slice(0, MAX_KEYS)
    // The signer would refuse an input of the person's with a hash type it signs none of after the sheet; the keys say whether the input is the person's, so they are asked for only when one could be.
    if (namesUnsignedHashType(payload, () => true)) {
      if (keys.length === 0 && !again) return needs(asks)
      const owned = ownedScripts(keys)
      if (namesUnsignedHashType(payload, (script) => owned.has(hex.encode(script)))) return { ok: false, reason: 'unavailable', words: HASH_TYPE_REFUSAL_WORDS }
    }
    const request: SignRequest = named.length === 0 ? made.request : { ...made.request, ownIndexes: named }
    return { ok: true, kind: 'sign', request, carry: { v: 2, network, scheme: request.scheme, path, payload, ...(named.length === 0 ? {} : { ownIndexes: named }) }, asks: PAYMENT, keys: asks }
  }

  async function message (operation: CryptoOperation, from: SigningSource, network: BtcNetwork): Promise<Asked> {
    const made = await crypto.prepare(operation, from)
    if (!made.ok) return refuse(made.reason)
    const { scheme, path, payload } = made.request
    return { ok: true, kind: 'sign', request: made.request, carry: { v: 2, network, scheme, path, payload }, asks: MESSAGE, keys: [{ scheme, path }] }
  }

  /** A spend of a lockup through its refund leaf, signed by the key of the leg's index: the only key outside the address the call was made for that a request here names. */
  async function leafSpend (operation: CryptoOperation, from: SigningSource, keys: readonly AnsweredKey[], network: BtcNetwork, again: boolean): Promise<Asked> {
    const [, index, payeePath] = operation.args
    if (!isIndex(index) || (payeePath !== undefined && typeof payeePath !== 'string')) return refuse('bad-arguments')
    const parts = parseBtcPath(payeePath ?? from.path)
    if (parts === null) return refuse('bad-arguments')
    const asks: KeyAsk[] = [{ scheme: ECDSA_SCHEME, path: swapRefundPath(network, index) }, { scheme: schemeOfPurpose(parts.purpose), path: btcPath(parts) }]
    if (missing(keys, asks).length > 0) return again ? noKey() : needs(asks)
    const refunder = createSwapRefundCrypto({ publicKey: async (scheme, path) => keyOf(keys, { scheme, path }) ?? null })
    const made = await refunder.prepare(operation, from)
    if (!made.ok) return refuse(made.reason)
    const { scheme, path, payload } = made.request
    return { ok: true, kind: 'sign', request: made.request, carry: { v: 2, network, scheme, path, payload, refundKey: keyOf(keys, asks[0] as KeyAsk) as Uint8Array }, asks: LEAF, keys: asks }
  }

  return async (operation: CryptoOperation, from: SigningSource, keys: readonly AnsweredKey[], about: BtcAbout, again: boolean = false): Promise<Asked> => {
    const network = networkOfSource(from)
    if (network === null) return refuse('bad-arguments')
    const { name, args } = operation
    switch (name) {
      case 'getAddresses': return args.length === 0 ? answer([from.address]) : refuse('bad-arguments')
      // The browser hands the default list first.
      case 'getAddressLists': return args.length === 0 ? answer((about.lists ?? []).map(({ id, label, format }, at) => ({ id, label, ...(format === undefined ? {} : { format }), isDefault: at === 0 }))) : refuse('bad-arguments')
      case 'legKey': {
        const [index] = args
        if (args.length !== 1 || !isIndex(index)) return refuse('bad-arguments')
        const ask: KeyAsk = { scheme: ECDSA_SCHEME, path: swapRefundPath(network, index) }
        const key = keyOf(keys, ask)
        return key === undefined ? (again ? noKey() : needs([ask])) : answer(key)
      }
      case 'buildTransaction': return await build(args, from, keys, about, again)
      case 'signTransaction': return await payment(operation, from, keys, about, network, again)
      case 'signMessage': return await message(operation, from, network)
      case 'signLeafSpend': return await leafSpend(operation, from, keys, network, again)
      default: return refuse('unsupported-operation')
    }
  }
}
