// Presents a Bitcoin Crypto, one key's address and a signing function as the implementation of BTC_0_1 that `runConformance` calls, so the module's behaviour vectors can be run against the
// code that will answer for real. The Crypto does what a Crypto does (the address, the request, the answer); what no Crypto does (the transaction a payment builds, the lists the wallet offers) is
// the wallet's own and is answered here the way the wallet answers it. The key is the one of the BIP-39 phrase every published vector for Bitcoin uses.
import type { SignRequest } from '../../../wallet/account.js'
import type { AnsweredKey, CoreCrypto, CryptoOperation, CryptoRefusal, PlainValue, SigningSource } from '../../../wallet/crypto.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { derivePrivateKey, derivePublicKey } from '../keys/hd.js'
import { seedFromPhrase } from '../keys/mnemonic.js'
import { signBtcPayload, fingerprintOf, type BtcSigner } from '../sign-payloads/btc.js'
import { buildCall } from './btc-build-call.js'
import type { BuildOutcome } from './btc-build-call.js'
import { ECDSA_SCHEME } from './btc-paths.js'

/** The shape `runConformance` calls an implementation by: a function name and its arguments, answered or rejected with an error carrying a `code`. */
export type BtcInvoke = (fn: string, args: readonly unknown[]) => Promise<unknown>

/** Signs one request with the key at its path and returns the signature, or null when nobody signs. */
export type ConformanceSigner = (request: SignRequest) => Promise<Uint8Array | null>

export interface BtcConformanceParts {
  readonly crypto: Pick<CoreCrypto, 'prepare' | 'finish'>
  /** The address a site would have chosen, with the path and scheme of its key. */
  readonly from: SigningSource
  readonly sign: ConformanceSigner
  /** The keys the wallet pins for a request and hands the Crypto with the answer. */
  readonly keys: (request: SignRequest) => readonly AnsweredKey[]
  /** What the wallet answers to `buildTransaction`, which no Crypto does. */
  readonly build: (args: readonly PlainValue[], from: SigningSource) => Promise<BuildOutcome>
  /** The Address lists the wallet offers for the code, as `getAddressLists` answers them. */
  readonly lists: readonly { readonly id: string, readonly label: string, readonly format: string, readonly isDefault: boolean }[]
}

const CODE_OF_REFUSAL: Readonly<Record<CryptoRefusal, string>> = {
  'bad-arguments': 'invalid',
  'unsupported-operation': 'unavailable',
  sighash: 'invalid',
  'bad-signature': 'unavailable',
  unavailable: 'unavailable',
  failed: 'unavailable'
}

const refusal = (code: string): Error => Object.assign(new Error(code), { code })
const failWith = (reason: CryptoRefusal): never => { throw refusal(CODE_OF_REFUSAL[reason]) }

async function signed (parts: BtcConformanceParts, operation: CryptoOperation): Promise<PlainValue> {
  const prepared = await parts.crypto.prepare(operation, parts.from)
  if (!prepared.ok) return failWith(prepared.reason)
  const signature = await parts.sign(prepared.request)
  if (signature === null) throw refusal('denied')
  const finished = await parts.crypto.finish(operation, prepared.carry, signature, parts.keys(prepared.request))
  return finished.ok ? finished.result : failWith(finished.reason)
}

export function btcConformanceInvoke (parts: BtcConformanceParts): BtcInvoke {
  return async (fn, args) => {
    const plain = args as readonly PlainValue[]
    switch (fn) {
      case 'getAddresses':
        return [parts.from.address]
      case 'getAddressLists':
        return parts.lists.map((list) => ({ ...list }))
      case 'buildTransaction': {
        const built = await parts.build(plain, parts.from)
        return built.ok ? built.result : failWith(built.reason)
      }
      case 'signTransaction':
      case 'signMessage':
        return await signed(parts, { name: fn, args: plain })
      default:
        throw refusal('unavailable')
    }
  }
}

/** The BIP-39 phrase every published wallet vector for Bitcoin uses, and the path of its first native segwit address. */
export const CONFORMANCE_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
export const CONFORMANCE_PATH = 'm/84\'/0\'/0\'/0/0'
const CONFORMANCE_LISTS = [
  { id: 'list-segwit', label: 'Native SegWit', format: 'p2wpkh', isDefault: true },
  { id: 'list-taproot', label: 'Taproot', format: 'p2tr', isDefault: false }
] as const

/** The network of the run: it holds no transaction, so a funding transaction is read as not found, and it refuses every other read. */
export const conformanceNet = async (fn: string): Promise<unknown> => {
  if (fn === 'getTransaction') return null
  throw Object.assign(new Error(`the conformance network does not answer ${fn}`), { code: 'unavailable' })
}

/** The calls of BTC_0_1 on `crypto`, answered over the key of the published phrase and a network that holds no transaction. */
export function btcConformanceFor (crypto: Pick<CoreCrypto, 'addressFromKey' | 'prepare' | 'finish'>): ConformanceInvoke {
  const seed = seedFromPhrase(CONFORMANCE_PHRASE)?.seed
  if (seed === undefined) throw new Error('the conformance phrase gives no key')
  const publicKeyAt = (path: string): Uint8Array | null => derivePublicKey(seed, path)
  const master = publicKeyAt('m')
  if (master === null) throw new Error('the conformance phrase gives no master key')
  const signer: BtcSigner = { fingerprint: fingerprintOf(master), privateKeyAt: (path) => derivePrivateKey(seed, path) }
  const key = publicKeyAt(CONFORMANCE_PATH)
  if (key === null) throw new Error('the conformance phrase gives no key at its path')
  let from: SigningSource | undefined
  const source = async (): Promise<SigningSource> => {
    if (from === undefined) {
      const address = await crypto.addressFromKey(key, { path: CONFORMANCE_PATH })
      if (address === null) throw refusal('unavailable')
      from = { accountId: 'conformance', path: CONFORMANCE_PATH, scheme: ECDSA_SCHEME, address }
    }
    return from
  }
  return async (fn, args) => {
    const at = await source()
    return await btcConformanceInvoke({
      crypto,
      from: at,
      lists: CONFORMANCE_LISTS,
      keys: (request) => { const publicKey = publicKeyAt(request.path); return publicKey === null ? [] : [{ scheme: request.scheme, path: request.path, publicKey }] },
      build: async (given, source) => await buildCall(given, source, { publicKey: async (_scheme, path) => publicKeyAt(path), getTransaction: async () => null }),
      sign: async (request) => { const outcome = signBtcPayload(request, signer); return outcome.ok ? outcome.signature : null }
    })(fn, args)
  }
}
