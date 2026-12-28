import { describe, expect, it } from 'vitest'
import { chacha20 } from '@noble/ciphers/chacha'
import { schnorr } from '@noble/curves/secp256k1'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import published from '../nip44.vectors.json'
import { cipher, conversationKey, decrypt, encrypt, messageKeys, Nip44Error, paddedLength, type Nip44Failure } from '../nip44.js'

const v2 = published.v2
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

function failure (run: () => unknown): Nip44Failure | undefined {
  try {
    run()
  } catch (error) {
    if (error instanceof Nip44Error) return error.reason
    throw error
  }
  return undefined
}

describe('the published NIP-44 vectors', () => {
  it('give the conversation key of every valid pair', () => {
    expect(v2.valid.get_conversation_key).toHaveLength(35)
    for (const row of v2.valid.get_conversation_key) {
      expect(bytesToHex(conversationKey(hexToBytes(row.sec1), hexToBytes(row.pub2))), row.conversation_key).toBe(row.conversation_key)
    }
  })

  it('give the message keys of a conversation key and a nonce', () => {
    const set = v2.valid.get_message_keys
    expect(set.keys.length).toBeGreaterThanOrEqual(32)
    for (const row of set.keys) {
      const keys = messageKeys(hexToBytes(set.conversation_key), hexToBytes(row.nonce))
      expect([bytesToHex(keys.chachaKey), bytesToHex(keys.chachaNonce), bytesToHex(keys.hmacKey)]).toEqual([row.chacha_key, row.chacha_nonce, row.hmac_key])
    }
  })

  it('give the padded length of every length', () => {
    expect(v2.valid.calc_padded_len.length).toBeGreaterThanOrEqual(24)
    for (const [length, padded] of v2.valid.calc_padded_len) expect(paddedLength(length as number), String(length)).toBe(padded)
  })

  it('are encrypted to the payload and decrypted to the text, from either side', () => {
    for (const row of v2.valid.encrypt_decrypt) {
      const key = hexToBytes(row.conversation_key)
      expect(bytesToHex(conversationKey(hexToBytes(row.sec1), schnorr.getPublicKey(hexToBytes(row.sec2)))), row.payload).toBe(row.conversation_key)
      expect(bytesToHex(conversationKey(hexToBytes(row.sec2), schnorr.getPublicKey(hexToBytes(row.sec1))))).toBe(row.conversation_key)
      expect(text(encrypt(utf8(row.plaintext), key, hexToBytes(row.nonce)))).toBe(row.payload)
      expect(text(decrypt(utf8(row.payload), key))).toBe(row.plaintext)
    }
  })

  it('hold for the long messages, by the checksums of the text and of the payload', () => {
    expect(v2.valid.encrypt_decrypt_long_msg).toHaveLength(3)
    for (const row of v2.valid.encrypt_decrypt_long_msg) {
      const plaintext = utf8(row.pattern.repeat(row.repeat))
      const payload = encrypt(plaintext, hexToBytes(row.conversation_key), hexToBytes(row.nonce))
      expect(bytesToHex(sha256(plaintext))).toBe(row.plaintext_sha256)
      expect(bytesToHex(sha256(payload))).toBe(row.payload_sha256)
      expect(decrypt(payload, hexToBytes(row.conversation_key))).toEqual(plaintext)
    }
  })

  it('refuse a text of no byte and of more than 65535', () => {
    for (const length of v2.invalid.encrypt_msg_lengths) {
      expect(failure(() => encrypt(new Uint8Array(length).fill(97), new Uint8Array(32).fill(1))), String(length)).toBe('bad-length')
    }
  })

  it('refuse every invalid conversation key', () => {
    expect(v2.invalid.get_conversation_key).toHaveLength(8)
    for (const row of v2.invalid.get_conversation_key) {
      expect(failure(() => conversationKey(hexToBytes(row.sec1), hexToBytes(row.pub2))), row.note).toMatch(/^bad-(secret|public)-key$/)
    }
  })

  it('refuse every invalid payload', () => {
    expect(v2.invalid.decrypt).toHaveLength(12)
    for (const row of v2.invalid.decrypt) {
      expect(failure(() => decrypt(utf8(row.payload), hexToBytes(row.conversation_key))), row.note).toBeDefined()
    }
  })
})

describe('what is refused beyond the vectors', () => {
  const key = hexToBytes(v2.valid.encrypt_decrypt[0]?.conversation_key ?? '')
  const withLengthPrefix = (prefix: number[], body: number, padded: number): Uint8Array => {
    const plain = new Uint8Array(prefix.length + padded)
    plain.set(prefix)
    plain.fill(97, prefix.length, prefix.length + body)
    return plain
  }

  it('names the reason and never carries the key or the text', () => {
    const secret = 'my private message'
    const payload = text(encrypt(utf8(secret), key))
    const broken = `${payload.slice(0, 40)}${payload[40] === 'A' ? 'B' : 'A'}${payload.slice(41)}`
    try {
      decrypt(utf8(broken), key)
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(Nip44Error)
      expect((error as Error).message).toBe('NIP-44: bad-mac')
      expect(JSON.stringify(error)).not.toContain(secret)
    }
  })

  it('refuses text that is not UTF-8, on the way in and on the way out', () => {
    expect(failure(() => encrypt(Uint8Array.of(0xc3, 0x28), key))).toBe('bad-text')
    const padded = new Uint8Array(34)
    padded.set([0, 2, 0xc3, 0x28])
    expect(failure(() => decrypt(encryptRaw(padded), key))).toBe('bad-text')
  })

  it('refuses the extended length prefix newer revisions of the standard add', () => {
    const large = withLengthPrefix([0, 0, 0, 1, 0, 1], 65_536, 65_536)
    expect(failure(() => decrypt(encryptRaw(large), key))).toBe('bad-payload')
    const small = withLengthPrefix([0, 0, 0, 0, 0, 5], 5, 32)
    expect(failure(() => decrypt(encryptRaw(small), key))).toBe('bad-padding')
  })

  it('refuses a length prefix of zero and a payload whose padding is not the standard padding', () => {
    expect(failure(() => decrypt(encryptRaw(new Uint8Array(34)), key))).toBe('bad-padding')
    const short = withLengthPrefix([0, 40], 40, 40)
    expect(failure(() => decrypt(encryptRaw(short), key))).toBe('bad-padding')
  })

  it('draws a fresh nonce for each message', () => {
    const one = text(encrypt(utf8('same'), key))
    const two = text(encrypt(utf8('same'), key))
    expect(one).not.toBe(two)
    expect(text(decrypt(utf8(two), key))).toBe('same')
  })

  it('refuses a version it does not know and the flag for another encoding', () => {
    const payload = text(encrypt(utf8('x'), key))
    expect(failure(() => decrypt(utf8(`#${payload.slice(1)}`), key))).toBe('unsupported-version')
    const bytes = Uint8Array.from(Buffer.from(payload, 'base64'))
    bytes[0] = 1
    expect(failure(() => decrypt(utf8(Buffer.from(bytes).toString('base64')), key))).toBe('unsupported-version')
  })
})

describe('one cipher call of an Account', () => {
  const alice = hexToBytes('0000000000000000000000000000000000000000000000000000000000000001')
  const bob = hexToBytes('0000000000000000000000000000000000000000000000000000000000000002')

  it('encrypts for a peer and decrypts for the other side', () => {
    const payload = cipher(alice, { direction: 'encrypt', peerPublicKey: schnorr.getPublicKey(bob), payload: utf8('hello bob') })
    expect(text(payload)).toMatch(/^[A-Za-z0-9+/]+=*$/)
    expect(text(cipher(bob, { direction: 'decrypt', peerPublicKey: schnorr.getPublicKey(alice), payload }))).toBe('hello bob')
  })

  it('gives the published payload when it is given the published nonce', () => {
    const row = v2.valid.encrypt_decrypt[0]
    if (row === undefined) throw new Error('no vector')
    const payload = cipher(hexToBytes(row.sec1), { direction: 'encrypt', peerPublicKey: schnorr.getPublicKey(hexToBytes(row.sec2)), payload: utf8(row.plaintext) }, hexToBytes(row.nonce))
    expect(text(payload)).toBe(row.payload)
  })

  it('refuses a peer key that is not on the curve and one of the wrong length', () => {
    const request = { direction: 'encrypt', payload: utf8('x') } as const
    expect(failure(() => cipher(alice, { ...request, peerPublicKey: new Uint8Array(32).fill(255) }))).toBe('bad-public-key')
    expect(failure(() => cipher(alice, { ...request, peerPublicKey: new Uint8Array(31) }))).toBe('bad-public-key')
    expect(failure(() => cipher(new Uint8Array(32), { ...request, peerPublicKey: schnorr.getPublicKey(bob) }))).toBe('bad-secret-key')
  })
})

/** A payload whose padded plaintext is `padded`, for the shapes a real encrypter never makes. */
function encryptRaw (padded: Uint8Array): Uint8Array {
  const key = hexToBytes(v2.valid.encrypt_decrypt[0]?.conversation_key ?? '')
  const nonce = new Uint8Array(32).fill(7)
  const keys = messageKeys(key, nonce)
  const ciphertext = chacha20(keys.chachaKey, keys.chachaNonce, padded)
  const mac = hmac(sha256, keys.hmacKey, Buffer.concat([nonce, ciphertext]))
  return utf8(Buffer.concat([Uint8Array.of(2), nonce, ciphertext, mac]).toString('base64'))
}
