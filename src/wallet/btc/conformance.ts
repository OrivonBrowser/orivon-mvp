// Presents the Bitcoin Crypto, one key's address and a signing function as the implementation of BTC_0_1 that
// `runConformance` calls, so the module's behaviour vectors can be run against the code that will answer for real.
import type { SignRequest } from '../account.js'
import type { CryptoOperation, CryptoRefusal, PlainValue, SigningSource } from '../crypto.js'
import type { BtcCrypto } from './btc-crypto.js'

/** The shape `runConformance` calls an implementation by: a function name and its arguments, answered or rejected with an error carrying a `code`. */
export type BtcInvoke = (fn: string, args: readonly unknown[]) => Promise<unknown>

/** Signs one request with the key at its path and returns the signature, or null when nobody signs. */
export type ConformanceSigner = (request: SignRequest) => Promise<Uint8Array | null>

export interface BtcConformanceParts {
  readonly crypto: BtcCrypto
  /** The address a site would have chosen, with the path and scheme of its key. */
  readonly from: SigningSource
  readonly sign: ConformanceSigner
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
  const finished = await parts.crypto.finish(operation, prepared.carry, signature)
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
        const built = await parts.crypto.build(plain, parts.from)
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
