import { describe, expect, it } from 'vitest'
import { KEY_SECRET } from '../config.js'
import { keySecretOf } from '../secret.js'
import type { CipherStore, SecretsApi } from '../secret.js'

const counting = (start: number): ((length: number) => Uint8Array) => { let next = start; return (length) => Uint8Array.from({ length }, () => next++ % 256) }

function keyring (available = true): SecretsApi & { sealed: number } {
  const state = { sealed: 0 }
  return {
    get sealed () { return state.sealed },
    available: async () => available,
    encrypt: async (plaintext) => { state.sealed += 1; return plaintext.map((byte) => byte ^ 0x5a) },
    decrypt: async (ciphertext) => ciphertext.map((byte) => byte ^ 0x5a)
  }
}

function store (initial: string | null = null): CipherStore & { value: string | null } {
  const held = { value: initial }
  return { get value () { return held.value }, get: () => held.value, set: (value) => { held.value = value } }
}

describe('the secret that seals the node\'s keys', () => {
  it('is made and sealed at the first start, opened at the next, and kept', async () => {
    const secrets = keyring()
    const kept = store()
    const first = await keySecretOf(secrets, kept, counting(1))
    expect(first.kept).toBe(true)
    expect(first.value).toMatch(KEY_SECRET)
    expect(kept.value).not.toBeNull()
    expect(kept.value).not.toContain(first.value)
    const second = await keySecretOf(secrets, kept, counting(99))
    expect(second).toEqual(first)
    expect(secrets.sealed).toBe(1)
  })

  it('lives for this run only with no keyring, and keeps nothing', async () => {
    const kept = store()
    for (const secrets of [undefined, keyring(false)]) {
      const secret = await keySecretOf(secrets, kept, counting(3))
      expect(secret.kept).toBe(false)
      expect(secret.value).toMatch(KEY_SECRET)
    }
    expect(kept.value).toBeNull()
  })

  it('lives for this run only when the keyring refuses every call, as the door does a host an install is testing, which holds no grant', async () => {
    const refusing: SecretsApi = {
      available: async () => { throw Object.assign(new Error('denied'), { code: 'denied' }) },
      encrypt: async () => { throw Object.assign(new Error('denied'), { code: 'denied' }) },
      decrypt: async () => { throw Object.assign(new Error('denied'), { code: 'denied' }) }
    }
    const kept = store()
    const secret = await keySecretOf(refusing, kept, counting(5))
    expect(secret.kept).toBe(false)
    expect(secret.value).toMatch(KEY_SECRET)
    expect(kept.value).toBeNull()
  })

  it('lives for this run only when the keyring cannot open what it sealed, and leaves the ciphertext as it is', async () => {
    const kept = store('bm90IGEga2V5')
    const broken: SecretsApi = { ...keyring(), decrypt: async () => { throw new Error('no keyring') } }
    expect((await keySecretOf(broken, kept, counting(5))).kept).toBe(false)
    expect(kept.value).toBe('bm90IGEga2V5')
    const short = keyring()
    expect((await keySecretOf(short, store('AQID'), counting(7))).kept).toBe(false)
  })

  it('is another secret each run that has none kept', async () => {
    expect((await keySecretOf(undefined, store())).value).not.toBe((await keySecretOf(undefined, store())).value)
  })
})
