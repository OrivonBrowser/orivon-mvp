// Runs the behaviour vectors of NOSTR_0_1 (`runConformance`) against a Crypto, through an Account that holds a
// published test key and nothing else. The person's Account is never reached.
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { CIPHER_SCHEME, type AccountProvider, type AccountRefusal, type SignContext } from '../../../wallet/account.js'
import type { CryptoOperation, CoreCrypto, CryptoRefusal, SigningSource } from '../../../wallet/crypto.js'
import { derivePrivateKey } from '../keys/hd.js'
import { seedFromPhrase } from '../keys/mnemonic.js'
import { signSchnorr, xOnlyPublicKey } from '../keys/secp256k1.js'
import { NOSTR_EVENT, nostrEventDigest } from '../sign-payloads/nostr.js'
import { finishNostrCipher, prepareNostrCipher } from './nostr-cipher.js'
import { NOSTR_SCHEME } from './nostr-code.js'
import { cipher, Nip44Error } from './nip44.js'
import { hexOf, publicKeyOfNpub } from './npub.js'

/** The first row of the NIP-06 test vectors, and the key of the second, which the vectors encrypt to. */
export const NOSTR_CONFORMANCE = {
  phrase: 'leader monkey parrot ring guide accident before fence cannon height naive bean',
  path: 'm/44\'/1237\'/0\'/0/0',
  peerPublicKey: 'd41b22899549e1f3d335a31002cfd382174006e166d3e658e3a5eecdb6463573'
} as const

export const CONFORMANCE_ACCOUNT_ID = 'conformance'

export type ConformanceAccount = Pick<AccountProvider, 'accountGetKey' | 'accountOperate' | 'accountCipher'>

const NO_CONTEXT: SignContext = {}
const refusal = (reason: AccountRefusal): { readonly ok: false, readonly reason: AccountRefusal } => ({ ok: false, reason })

/** An Account for the key of `NOSTR_CONFORMANCE` alone. It answers what the built-in Account answers for the schnorr scheme and refuses every other path. */
export function createConformanceAccount (): ConformanceAccount {
  const seed = seedFromPhrase(NOSTR_CONFORMANCE.phrase)
  const secret = seed === null ? null : derivePrivateKey(seed.seed, NOSTR_CONFORMANCE.path)
  seed?.seed.fill(0)
  if (secret === null) throw new Error('the conformance phrase gives no key')
  const publicKey = xOnlyPublicKey(secret)
  const serves = (accountId: string, path: string): boolean => accountId === CONFORMANCE_ACCOUNT_ID && path === NOSTR_CONFORMANCE.path
  return {
    accountGetKey: (accountId, request) => Promise.resolve(
      request.scheme === NOSTR_SCHEME && serves(accountId, request.path) ? { ok: true, publicKey } : refusal('path-not-served')),
    async accountOperate (accountId, request) {
      if (request.scheme !== NOSTR_SCHEME || request.payloadType !== NOSTR_EVENT || !serves(accountId, request.path)) return refusal('unsupported')
      const digest = await nostrEventDigest(request.payload, publicKey)
      return digest === null ? refusal('unsupported') : { ok: true, signature: signSchnorr(digest, secret) }
    },
    accountCipher (accountId, request) {
      if (request.scheme !== CIPHER_SCHEME || !serves(accountId, request.path)) return Promise.resolve(refusal('unsupported'))
      try {
        const bytes = cipher(secret, request)
        return Promise.resolve(request.direction === 'encrypt' ? { ok: true, direction: 'encrypt', ciphertext: bytes } : { ok: true, direction: 'decrypt', plaintext: bytes })
      } catch (error) {
        return Promise.resolve(refusal(error instanceof Nip44Error ? 'rejected' : 'failed'))
      }
    }
  }
}

type VectorErrorCode = 'invalid' | 'unavailable'

function vectorError (code: VectorErrorCode): Error {
  return Object.assign(new Error(`conformance: ${code}`), { code })
}

const codeOf = (reason: CryptoRefusal | AccountRefusal): VectorErrorCode =>
  reason === 'bad-arguments' || reason === 'unsupported-operation' || reason === 'sighash' || reason === 'rejected' ? 'invalid' : 'unavailable'

/**
 * How the vectors of NOSTR_0_1 reach `crypto`: the address and the signing request come from the Crypto, the signature
 * and the private messages from `account`, as the wallet does, and a refusal is the error code the vector expects.
 */
export function nostrConformanceInvoke (crypto: CoreCrypto, account: ConformanceAccount = createConformanceAccount()): ConformanceInvoke {
  const keyRequest = { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path }
  async function source (): Promise<{ readonly from: SigningSource, readonly hex: string }> {
    const key = await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, keyRequest)
    if (!key.ok) throw vectorError('unavailable')
    const address = await crypto.addressFromKey(key.publicKey, { path: NOSTR_CONFORMANCE.path })
    if (address === null) throw vectorError('unavailable')
    const x = key.publicKey.length === 33 ? key.publicKey.slice(1) : key.publicKey
    if (hexOf(publicKeyOfNpub(address) ?? new Uint8Array()) !== hexOf(x)) throw vectorError('invalid')
    return { from: { accountId: CONFORMANCE_ACCOUNT_ID, path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME, address }, hex: hexOf(x) }
  }
  return async (fn, args) => {
    const { from, hex } = await source()
    const operation: CryptoOperation = { name: fn, args: args as CryptoOperation['args'] }
    if (fn === 'getPublicKey') return { hex, npub: from.address }
    if (fn === 'signEvent') {
      const prepared = await crypto.prepare(operation, from)
      if (!prepared.ok) throw vectorError(codeOf(prepared.reason))
      const signed = await account.accountOperate(CONFORMANCE_ACCOUNT_ID, prepared.request)
      if (!signed.ok) throw vectorError(codeOf(signed.reason))
      const finished = await crypto.finish(operation, prepared.carry, signed.signature)
      if (!finished.ok) throw vectorError(codeOf(finished.reason))
      return finished.result
    }
    if (fn === 'nip44Encrypt' || fn === 'nip44Decrypt') {
      const prepared = prepareNostrCipher(operation, from)
      if (!prepared.ok) throw vectorError(codeOf(prepared.reason))
      const result = await account.accountCipher(CONFORMANCE_ACCOUNT_ID, prepared.request)
      if (!result.ok) throw vectorError(codeOf(result.reason))
      const finished = finishNostrCipher(operation, result)
      if (!finished.ok) throw vectorError(codeOf(finished.reason))
      return finished.result
    }
    throw vectorError('invalid')
  }
}
