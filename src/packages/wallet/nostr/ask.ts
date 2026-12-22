// What the Nostr Crypto answers to `prepare` for each function of NOSTR_0_1, in the shapes `CRYPTO_RULES_0_2` names: a request for the Account to sign, the cipher call the Account is to work, or
// the public key, which needs no Account. A private message's answer also carries `request`: the bytes the facts and the risk are read from (the direction, the peer's key and the text or
// payload), since `read` is handed a request and nothing else. It asks for no key, signs nothing and holds nothing.
import type { CryptoOperation, CryptoRefusal, PlainValue, SigningSource } from '../../../wallet/crypto.js'
import { CIPHER_SCHEME } from '../../../wallet/account.js'
import type { CipherRequest, SignRequest } from '../../../wallet/account.js'
import { nostrCipherFactsPayload } from '../../../wallet/nostr/nostr-decoder.js'
import { prepareNostrCipher } from '../../../wallet/nostr/nostr-cipher.js'
import { NOSTR_SCHEME } from '../../../wallet/nostr/nostr-code.js'
import { hexOf, publicKeyOfNpub } from '../../../wallet/nostr/npub.js'
import { createNostrCrypto } from './crypto.js'

const SIGN = 'sign a Nostr event'
const ENCRYPT = 'encrypt a private message'
const DECRYPT = 'read a private message'

/** The request that stands for a cipher call, for `read` alone: the Account is handed `cipher`, never this. */
export type CipherFactsRequest = Omit<SignRequest, 'context'> & { readonly context: Readonly<Record<string, string>> }

export type Asked =
  | { readonly ok: false, readonly reason: CryptoRefusal }
  | { readonly ok: true, readonly kind: 'answer', readonly value: PlainValue }
  | { readonly ok: true, readonly kind: 'sign', readonly request: SignRequest, readonly carry: PlainValue, readonly asks: string }
  | {
    readonly ok: true
    readonly kind: 'cipher'
    readonly cipher: { readonly direction: CipherRequest['direction'], readonly path: string, readonly peer: Uint8Array, readonly payload: Uint8Array }
    readonly request: CipherFactsRequest
    readonly asks: string
    readonly confirm: string
  }

const refuse = (reason: CryptoRefusal): Asked => ({ ok: false, reason })

export function createNostrAsk () {
  const crypto = createNostrCrypto()

  function cipher (operation: CryptoOperation, from: SigningSource): Asked {
    const prepared = prepareNostrCipher(operation, from)
    if (!prepared.ok) return refuse(prepared.reason)
    const { direction, path, peerPublicKey, payload } = prepared.request
    const facts = nostrCipherFactsPayload(direction, peerPublicKey, payload)
    if (facts === null) return refuse('bad-arguments')
    return {
      ok: true,
      kind: 'cipher',
      cipher: { direction, path, peer: peerPublicKey, payload },
      request: { scheme: CIPHER_SCHEME, path, payloadType: CIPHER_SCHEME, payload: facts, context: {} },
      asks: direction === 'encrypt' ? ENCRYPT : DECRYPT,
      confirm: direction === 'encrypt' ? 'Encrypt' : 'Read'
    }
  }

  return async (operation: CryptoOperation, from: SigningSource): Promise<Asked> => {
    switch (operation.name) {
      case 'getPublicKey': {
        const key = publicKeyOfNpub(from.address)
        if (operation.args.length !== 0 || key === null || from.scheme !== NOSTR_SCHEME) return refuse('bad-arguments')
        return { ok: true, kind: 'answer', value: { hex: hexOf(key), npub: from.address } }
      }
      case 'signEvent': {
        const made = await crypto.prepare(operation, from)
        if (!made.ok) return refuse(made.reason)
        return { ok: true, kind: 'sign', request: made.request, carry: made.carry ?? null, asks: SIGN }
      }
      case 'nip44Encrypt':
      case 'nip44Decrypt': return cipher(operation, from)
      default: return refuse('unsupported-operation')
    }
  }
}
