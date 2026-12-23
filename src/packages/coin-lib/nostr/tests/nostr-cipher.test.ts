import { describe, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import type { CryptoOperation, SigningSource } from '../../../../wallet/crypto.js'
import table from '../../../../standards/coins/nostr-0-1.vectors.json'
import { finishNostrCipher, prepareNostrCipher } from '../nostr-cipher.js'
import { NOSTR_SCHEME } from '../nostr-code.js'

const [first, second] = table.nip06
const from = (extra: Partial<SigningSource> = {}): SigningSource => ({ accountId: 'main', path: 'm/44\'/1237\'/0\'/0/0', scheme: NOSTR_SCHEME, address: first?.npub ?? '', ...extra })

describe('a private message', () => {
  const peer = second?.xOnlyPublicKey ?? ''
  const op = (name: string, ...args: unknown[]): CryptoOperation => ({ name, args: args as CryptoOperation['args'] })

  it('is encrypted by a request the Account answers: the text as UTF-8, the other key as 32 bytes, the site\'s path', () => {
    const prepared = prepareNostrCipher(op('nip44Encrypt', peer, 'héllo'), from())
    expect(prepared).toEqual({ ok: true, request: { scheme: 'nip44-v2', direction: 'encrypt', path: 'm/44\'/1237\'/0\'/0/0', peerPublicKey: hexToBytes(peer), payload: new TextEncoder().encode('héllo') } })
  })

  it('is read by a request that holds the payload text as ASCII', () => {
    const payload = `A${'B'.repeat(131)}`
    const prepared = prepareNostrCipher(op('nip44Decrypt', peer.toUpperCase(), payload), from())
    expect(prepared).toMatchObject({ ok: true, request: { direction: 'decrypt', peerPublicKey: hexToBytes(peer), payload: new TextEncoder().encode(payload) } })
  })

  it('refuses what is not the call: another name, a key that is not 32 bytes of hexadecimal, no text, text past 65535 bytes, a lone surrogate, text that is not base64 or is the wrong size', () => {
    const refusals: Array<[CryptoOperation, string]> = [
      [op('signEvent', peer, 'x'), 'unsupported-operation'],
      [op('nip44Encrypt', peer), 'bad-arguments'],
      [op('nip44Encrypt', peer, 'x', 'y'), 'bad-arguments'],
      [op('nip44Encrypt', peer.slice(2), 'x'), 'bad-arguments'],
      [op('nip44Encrypt', `${peer.slice(2)}zz`, 'x'), 'bad-arguments'],
      [op('nip44Encrypt', 5, 'x'), 'bad-arguments'],
      [op('nip44Encrypt', peer, ''), 'bad-arguments'],
      [op('nip44Encrypt', peer, 'a'.repeat(65_536)), 'bad-arguments'],
      [op('nip44Encrypt', peer, '€'.repeat(21_846)), 'bad-arguments'],
      [op('nip44Encrypt', peer, 'a\ud800'), 'bad-arguments'],
      [op('nip44Encrypt', peer, 7), 'bad-arguments'],
      [op('nip44Decrypt', peer, 'short'), 'bad-arguments'],
      [op('nip44Decrypt', peer, `#${'A'.repeat(200)}`), 'bad-arguments'],
      [op('nip44Decrypt', peer, 'A'.repeat(87_473)), 'bad-arguments'],
      [op('nip44Decrypt', peer, `${'A'.repeat(200)}€`), 'bad-arguments']
    ]
    for (const [operation, reason] of refusals) expect(prepareNostrCipher(operation, from()), JSON.stringify(operation).slice(0, 80)).toEqual({ ok: false, reason })
    expect(prepareNostrCipher(op('nip44Encrypt', peer, 'x'), from({ scheme: 'secp256k1-ecdsa' }))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(prepareNostrCipher(op('nip44Encrypt', peer, 'a'.repeat(65_535)), from()).ok).toBe(true)
  })

  it('is answered with the payload text, or the plaintext, and nothing else', () => {
    const encrypt = op('nip44Encrypt', peer, 'x')
    const decrypt = op('nip44Decrypt', peer, 'A'.repeat(200))
    const payload = new TextEncoder().encode(`Ag${'A'.repeat(140)}==`)
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'encrypt', ciphertext: payload })).toEqual({ ok: true, result: `Ag${'A'.repeat(140)}==` })
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new TextEncoder().encode('héllo') })).toEqual({ ok: true, result: 'héllo' })
    const failed = { ok: false, reason: 'failed' } as const
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'encrypt', ciphertext: new TextEncoder().encode('not base64 at all') })).toEqual(failed)
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'encrypt', ciphertext: new TextEncoder().encode('A'.repeat(87_473)) })).toEqual(failed)
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new TextEncoder().encode('\ufeffkept') })).toEqual({ ok: true, result: '\ufeffkept' })
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: Uint8Array.of(0xc3, 0x28) })).toEqual(failed)
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new Uint8Array(65_536).fill(97) })).toEqual(failed)
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new Uint8Array() })).toEqual(failed)
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'decrypt', plaintext: new Uint8Array(1) })).toEqual(failed)
    expect(finishNostrCipher(op('signEvent'), { ok: true, direction: 'decrypt', plaintext: new Uint8Array(1) })).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})
