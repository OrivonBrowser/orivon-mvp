// The answer the Nostr Crypto builds for a private-message call from the Account's result, which stands where a signature does. A result that is not in the shape its direction defines (a
// version 2 payload for a text that was to be sealed, UTF-8 text for a payload that was to be opened) is `bad-signature`: the Account answered what it was not asked. Nothing checks the
// message itself, which needs the Account's key. A signed event is `crypto.ts`'s.
import type { CryptoOperation, FinishResult } from '../../../wallet/crypto.js'
import { finishNostrCipher } from '../../../wallet/nostr/nostr-cipher.js'
import { hasPayloadShape } from '../../../wallet/nostr/nip44.js'

export const isCipherCall = (operation: CryptoOperation): boolean => operation.name === 'nip44Encrypt' || operation.name === 'nip44Decrypt'

export function finishCipher (operation: CryptoOperation, answer: Uint8Array): FinishResult {
  const encrypt = operation.name === 'nip44Encrypt'
  const finished = finishNostrCipher(operation, encrypt ? { ok: true, direction: 'encrypt', ciphertext: answer } : { ok: true, direction: 'decrypt', plaintext: answer })
  return finished.ok && (!encrypt || hasPayloadShape(answer)) ? finished : { ok: false, reason: 'bad-signature' }
}
