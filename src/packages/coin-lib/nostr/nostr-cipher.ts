// The requests an Account's cipher operation answers for `nip44Encrypt` and `nip44Decrypt`, and the answers built back from its result. These two are the browser's, not a Crypto's: the Account does the work
// (it computes the conversation key from its own private key), so a Crypto offered by an integration has nothing to add to a private message and is never asked.
import { CIPHER_SCHEME, MAX_PAYLOAD_CHARS, MAX_PLAINTEXT_BYTES, MIN_PAYLOAD_CHARS, type CipherRequest, type CipherResult, type Refused } from '../../../wallet/account.js'
import type { CryptoOperation, CryptoRefusal, FinishResult, SigningSource } from '../../../wallet/crypto.js'
import { NOSTR_SCHEME } from './nostr-code.js'
import { bytesOfHex } from './npub.js'

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })

export type CipherPrepared = { readonly ok: true, readonly request: CipherRequest } | { readonly ok: false, readonly reason: CryptoRefusal }

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const wellFormed = (text: string): boolean => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text)

/**
 * The request an Account's cipher operation answers for `nip44Encrypt(peer, text)` or `nip44Decrypt(peer, payload)`,
 * with the path of the site's address. The Account holds the conversation key, so the Crypto only checks the shape.
 */
export function prepareNostrCipher (operation: CryptoOperation, from: SigningSource): CipherPrepared {
  const direction = operation.name === 'nip44Encrypt' ? 'encrypt' : operation.name === 'nip44Decrypt' ? 'decrypt' : null
  if (direction === null) return refused('unsupported-operation')
  const [peer, text] = operation.args
  const peerPublicKey = operation.args.length === 2 ? bytesOfHex(peer, 32) : null
  if (peerPublicKey === null || typeof text !== 'string' || from.scheme !== NOSTR_SCHEME) return refused('bad-arguments')
  if (direction === 'encrypt') {
    const payload = new TextEncoder().encode(text)
    if (!wellFormed(text) || payload.length < 1 || payload.length > MAX_PLAINTEXT_BYTES) return refused('bad-arguments')
    return { ok: true, request: { scheme: CIPHER_SCHEME, direction, path: from.path, peerPublicKey, payload } }
  }
  if (text.length < MIN_PAYLOAD_CHARS || text.length > MAX_PAYLOAD_CHARS || !BASE64.test(text)) return refused('bad-arguments')
  return { ok: true, request: { scheme: CIPHER_SCHEME, direction, path: from.path, peerPublicKey, payload: new TextEncoder().encode(text) } }
}

/** The answer of `nip44Encrypt` or `nip44Decrypt` from the Account's result: the payload as text, or the plaintext, which must be text the Account was allowed to return. */
export function finishNostrCipher (operation: CryptoOperation, result: Exclude<CipherResult, Refused>): FinishResult {
  const direction = operation.name === 'nip44Encrypt' ? 'encrypt' : operation.name === 'nip44Decrypt' ? 'decrypt' : null
  if (direction === null) return refused('unsupported-operation')
  if (direction !== result.direction) return refused('failed')
  const bytes = result.direction === 'encrypt' ? result.ciphertext : result.plaintext
  if (!(bytes instanceof Uint8Array)) return refused('failed')
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (direction === 'encrypt') {
      return text.length >= MIN_PAYLOAD_CHARS && text.length <= MAX_PAYLOAD_CHARS && BASE64.test(text) ? { ok: true, result: text } : refused('failed')
    }
    return bytes.length >= 1 && bytes.length <= MAX_PLAINTEXT_BYTES ? { ok: true, result: text } : refused('failed')
  } catch {
    return refused('failed')
  }
}
