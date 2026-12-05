import { describe, expect, it } from 'vitest'
import { openPhrase, sealPhrase } from '../account/envelope.js'
import { HARDHAT, fakeSecrets } from './harness.js'

const hasSubsequence = (haystack: Uint8Array, needle: Uint8Array): boolean => haystack.some((_, at) => needle.every((byte, offset) => haystack[at + offset] === byte))

describe('a phrase sealed in the Account\'s storage', () => {
  it('is sealed under a data key, and only that key crosses to `secrets`: the phrase never does', async () => {
    const secrets = fakeSecrets()
    const sealed = await sealPhrase(HARDHAT, 'acct-1', { secrets })
    expect(secrets.sealed.map((bytes) => bytes.length)).toEqual([32])
    const phrase = new TextEncoder().encode(HARDHAT)
    for (const bytes of [...secrets.sealed, sealed.sealedKey, sealed.iv, sealed.cipher]) expect(hasSubsequence(bytes, phrase.slice(0, 8))).toBe(false)
    expect(sealed.iv).toHaveLength(12)
    expect(sealed.cipher.length).toBeGreaterThan(phrase.length)
  })

  it('opens to the phrase it sealed for the same account, and to nothing for another account or a tampered ciphertext', async () => {
    const secrets = fakeSecrets()
    const sealed = await sealPhrase(HARDHAT, 'acct-1', { secrets })
    expect(await openPhrase(sealed, 'acct-1', { secrets })).toEqual({ ok: true, phrase: HARDHAT })
    expect(await openPhrase(sealed, 'acct-2', { secrets })).toEqual({ ok: false, reason: 'invalid' })
    const tampered = { ...sealed, cipher: sealed.cipher.map((byte, at) => at === 0 ? byte ^ 1 : byte) }
    expect(await openPhrase(tampered, 'acct-1', { secrets })).toEqual({ ok: false, reason: 'invalid' })
    expect(await openPhrase({ ...sealed, sealedKey: Uint8Array.from([1, 2, 3]) }, 'acct-1', { secrets })).toEqual({ ok: false, reason: 'invalid' })
  })

  it('is two ciphertexts for one phrase sealed twice, and refuses to open while `secrets` cannot', async () => {
    const secrets = fakeSecrets()
    const first = await sealPhrase(HARDHAT, 'acct-1', { secrets })
    const second = await sealPhrase(HARDHAT, 'acct-1', { secrets })
    expect(first.cipher).not.toEqual(second.cipher)
    secrets.on = false
    expect(await openPhrase(first, 'acct-1', { secrets })).toEqual({ ok: false, reason: 'unavailable' })
    await expect(sealPhrase(HARDHAT, 'acct-1', { secrets })).rejects.toThrow()
  })
})
