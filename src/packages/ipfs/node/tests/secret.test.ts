import { describe, expect, it } from 'vitest'
import { KEY_SECRET } from '../config.js'
import { featureOptions } from '../protocol.js'
import { keepAnnouncedOptions, relayOptions } from '../relay.js'
import { keySecretOf, sealedSecretStore, startSecretOf } from '../secret.js'
import { memoryList } from './memory-list.test-helpers.js'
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

describe('where the sealed secret is kept', () => {
  const pageStorage = (initial: string | null = null) => ({ value: initial, getItem (): string | null { return this.value } })

  it('is committed before a start is given the secret as kept, and a later start opens it', async () => {
    const list = memoryList()
    list.hold = true
    let given: boolean | undefined
    const first = keySecretOf(keyring(), sealedSecretStore(list, pageStorage()), counting(1)).then((secret) => { given = secret.kept; return secret })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(given).toBeUndefined()
    list.held[0]?.(true)
    const made = await first
    expect(made.kept).toBe(true)
    expect(await keySecretOf(keyring(), sealedSecretStore(list, pageStorage()), counting(99))).toEqual(made)
  })

  it('gives a secret for this run only when the write is not committed or the storage cannot be read', async () => {
    const full = memoryList()
    full.breakWrites = true
    expect((await keySecretOf(keyring(), sealedSecretStore(full, pageStorage()))).kept).toBe(false)
    const gone = memoryList()
    gone.breakReads = true
    expect((await keySecretOf(keyring(), sealedSecretStore(gone, pageStorage()))).kept).toBe(false)
    expect(gone.writes).toBe(0)
  })

  it('opens the secret a profile keeps in the page\'s storage, and makes no other', async () => {
    const secrets = keyring()
    const list = memoryList()
    const earlier = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, index) => index ^ 0x5a)))
    const secret = await keySecretOf(secrets, sealedSecretStore(list, pageStorage(earlier)), counting(99))
    expect(secret).toEqual({ value: Array.from({ length: 32 }, (_, index) => index.toString(16).padStart(2, '0')).join(''), kept: true })
    expect(secrets.sealed).toBe(0)
    expect(list.writes).toBe(0)
  })
})

describe('the secret a start is given', () => {
  const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
  const PUBLISHING = { ...featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), ...relayOptions(RELAY) }

  it('goes to a start that has no way to be reached and no yes to publishing, since the key routes answer on every start of a build that seals its keys, and to no build that does not', async () => {
    const secrets = keyring()
    const kept = store()
    const plain = featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys', 'punch'])
    const secret = await startSecretOf(plain, secrets, kept)
    expect(secret).toMatchObject({ kept: true })
    expect(secret?.value).toMatch(KEY_SECRET)
    expect((await startSecretOf(PUBLISHING, secrets, kept))?.value).toBe(secret?.value)
    expect(await startSecretOf(featureOptions(['add', 'pin', 'car', 'publish']), secrets, kept)).toBeUndefined()
    expect(await startSecretOf({}, secrets, kept)).toBeUndefined()
  })

  it('is asked of the keyring only for a start that keeps keys, so a build that seals none and a person who switched announcing off are never asked', async () => {
    let asked = 0
    const counted: SecretsApi = { ...keyring(), available: async () => { asked += 1; return true } }
    const kept = store()
    const first = await startSecretOf(PUBLISHING, counted, kept)
    const askedBefore = asked
    expect(await startSecretOf({ ...PUBLISHING, ...keepAnnouncedOptions(false) }, counted, kept)).toBeUndefined()
    expect(await startSecretOf(featureOptions(['add', 'pin', 'car', 'publish']), counted, kept)).toBeUndefined()
    expect(asked).toBe(askedBefore)
    expect((await startSecretOf({ ...PUBLISHING, ...keepAnnouncedOptions(true) }, counted, kept))?.value).toBe(first?.value)
    // A build that seals its keys has them on every other start, with no relay and no yes to publishing.
    expect(await startSecretOf(featureOptions(['add', 'pin', 'car', 'publish', 'sealed-keys']), counted, kept)).toBeDefined()
  })
})
