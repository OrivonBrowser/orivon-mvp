import { describe, expect, it } from 'vitest'
import { createMemoryStore } from '../../integration/page-store.js'
import type { SecretsApi } from '../../node/secret.js'
import { createPageVault, VAULT_PATH_PREFIX } from '../page-vault.js'

function keyring (available = true): SecretsApi {
  return {
    available: async () => available,
    encrypt: async (plaintext) => plaintext.map((byte) => byte ^ 0x5a),
    decrypt: async (ciphertext) => ciphertext.map((byte) => byte ^ 0x5a)
  }
}

describe('the secrets the publisher keeps', () => {
  it('keeps a secret as ciphertext in the page\'s store and opens it again in a later run', async () => {
    const store = createMemoryStore()
    const first = createPageVault({ store, secrets: keyring() })
    await first.ready()
    expect(await first.put('fk-1', 'the key')).toBe(true)
    expect(await first.persistent()).toBe(true)
    const written = await store.get(`${VAULT_PATH_PREFIX}fk-1`)
    expect(written).toBeDefined()
    expect(new TextDecoder().decode(written)).not.toContain('the key')

    const next = createPageVault({ store, secrets: keyring() })
    expect(next.has('fk-1')).toBe(false)
    await next.ready()
    expect(next.has('fk-1')).toBe(true)
    expect(next.ids()).toEqual(['fk-1'])
    expect(await next.get('fk-1')).toBe('the key')
  })

  it('holds a secret for this run only, and writes nothing, when no keyring seals', async () => {
    for (const secrets of [undefined, keyring(false)]) {
      const store = createMemoryStore()
      const vault = createPageVault({ store, secrets })
      await vault.ready()
      expect(await vault.put('fk-1', 'the key')).toBe(true)
      expect(await vault.persistent()).toBe(false)
      expect(await vault.get('fk-1')).toBe('the key')
      expect(await store.keys()).toEqual([])
    }
  })

  it('seals nothing in a private session even with a keyring', async () => {
    const store = createMemoryStore()
    const vault = createPageVault({ store, secrets: keyring(), session: true })
    expect(await vault.put('fk-1', 'the key')).toBe(true)
    expect(await vault.persistent()).toBe(false)
    expect(await store.keys()).toEqual([])
  })

  it('removes a secret from the run and from the store, and refuses an id that could name a site', async () => {
    const store = createMemoryStore()
    const vault = createPageVault({ store, secrets: keyring() })
    await vault.ready()
    await vault.put('fk-1', 'the key')
    await vault.remove('fk-1')
    expect(vault.has('fk-1')).toBe(false)
    expect(await vault.get('fk-1')).toBeUndefined()
    expect(await store.keys()).toEqual([])
    expect(await vault.put('https://site.example/', 'x')).toBe(false)
    expect(await vault.put('', 'x')).toBe(false)
  })

  it('answers undefined for a ciphertext the keyring cannot open, and false for a store that cannot be written', async () => {
    const store = createMemoryStore()
    const sealing = createPageVault({ store, secrets: keyring() })
    await sealing.ready()
    await sealing.put('fk-1', 'the key')
    const broken: SecretsApi = { ...keyring(), decrypt: async () => { throw new Error('locked') } }
    const reading = createPageVault({ store, secrets: broken })
    await reading.ready()
    expect(await reading.get('fk-1')).toBeUndefined()
    const full = { ...createMemoryStore(), put: async () => { throw new Error('full') } }
    expect(await createPageVault({ store: full, secrets: keyring() }).put('fk-2', 'x')).toBe(false)
  })

  it('tells a read the browser refused for asking too much at once from a secret it cannot open, from none kept and from a secret it has', async () => {
    const store = createMemoryStore()
    const sealing = createPageVault({ store, secrets: keyring() })
    await sealing.ready()
    await sealing.put('fk-1', 'the key')
    const failing = (error: unknown): SecretsApi => ({ ...keyring(), decrypt: async () => { throw error } })
    const reading = async (secrets: SecretsApi): Promise<ReturnType<typeof sealing.read>> => {
      const vault = createPageVault({ store, secrets })
      await vault.ready()
      return await vault.read('fk-1')
    }
    expect(await sealing.read('fk-1')).toEqual({ state: 'ok', secret: 'the key' })
    expect(await sealing.read('fk-9')).toEqual({ state: 'none' })
    expect(await reading(failing(Object.assign(new Error('calling too frequently'), { code: 'limit' })))).toEqual({ state: 'refused' })
    expect(await reading(failing(Object.assign(new Error('bytes this origin did not produce'), { code: 'invalid' })))).toEqual({ state: 'unreadable' })
    // Anything else the browser or the store answers says nothing of the record: it is a read to ask again, never a key another version wrote.
    for (const code of ['timeout', 'internal', 'denied', 'unavailable']) expect(await reading(failing(Object.assign(new Error('the call failed'), { code })))).toEqual({ state: 'refused' })
    expect(await reading(failing(new Error('locked')))).toEqual({ state: 'refused' })
    expect(await reading(failing(null))).toEqual({ state: 'refused' })
    // A secret that is kept and has no keyring now is unreadable, and `get` answers undefined for every read that is not `ok`.
    const vault = createPageVault({ store, secrets: undefined })
    await vault.ready()
    expect(await vault.read('fk-1')).toEqual({ state: 'unreadable' })
    expect(await vault.get('fk-1')).toBeUndefined()
    const refused = createPageVault({ store, secrets: failing(Object.assign(new Error('x'), { code: 'limit' })) })
    await refused.ready()
    expect(await refused.get('fk-1')).toBeUndefined()
  })

  it('tells a store that failed to give the ciphertext back from one that lost it, and a secret that opens to no text from one that opens', async () => {
    const store = createMemoryStore()
    const sealing = createPageVault({ store, secrets: keyring() })
    await sealing.ready()
    await sealing.put('fk-1', 'the key')
    const failing = { ...store, get: async (): Promise<never> => { throw new Error('the page\'s storage failed') } }
    const broken = createPageVault({ store: failing, secrets: keyring() })
    await broken.ready()
    expect(await broken.read('fk-1')).toEqual({ state: 'refused' })
    const lost = createPageVault({ store: { ...store, get: async () => undefined }, secrets: keyring() })
    await lost.ready()
    expect(await lost.read('fk-1')).toEqual({ state: 'unreadable' })
    const notText = createPageVault({ store, secrets: { ...keyring(), decrypt: async () => new Uint8Array([0xff, 0xfe, 0xfd]) } })
    await notText.ready()
    expect(await notText.read('fk-1')).toEqual({ state: 'unreadable' })
  })

  it('asks the keyring again after the browser refused the question, and keeps the answer once it gave one', async () => {
    const store = createMemoryStore()
    const refusal = Object.assign(new Error('calling too frequently'), { code: 'limit' })
    const answers: Array<boolean | Error> = [refusal, refusal, true]
    let asked = 0
    const secrets: SecretsApi = { ...keyring(), available: async () => { const next = answers[asked] ?? true; asked += 1; if (next instanceof Error) throw next; return next } }
    const vault = createPageVault({ store, secrets })
    await vault.ready()
    // While the browser will not say whether a keyring seals, a secret is not kept for this run only without the caller knowing: it is not kept.
    expect(await vault.persistent()).toBe(false)
    expect(await vault.put('fk-1', 'the key')).toBe(false)
    expect(vault.has('fk-1')).toBe(false)
    expect(await store.keys()).toEqual([])
    // The next call asks again, and what it is told is sealed in the store.
    expect(await vault.put('fk-2', 'the next key')).toBe(true)
    expect(await vault.persistent()).toBe(true)
    expect(await store.keys()).toEqual([`${VAULT_PATH_PREFIX}fk-2`])
    expect(await vault.read('fk-2')).toEqual({ state: 'ok', secret: 'the next key' })
    expect(await vault.put('fk-3', 'another')).toBe(true)
    // Two refused questions and the answer after them, and no fourth question: an answer is kept for the run.
    expect(asked).toBe(3)
  })

  it('asks again after any refusal of the question, and keeps the answer "no keyring" for the run', async () => {
    for (const code of ['timeout', 'internal', 'denied']) {
      let asked = 0
      const secrets: SecretsApi = { ...keyring(), available: async () => { asked += 1; if (asked === 1) throw Object.assign(new Error('refused'), { code }); return true } }
      const vault = createPageVault({ store: createMemoryStore(), secrets })
      expect(await vault.persistent()).toBe(false)
      expect(await vault.persistent()).toBe(true)
      expect(asked).toBe(2)
    }
    let asked = 0
    const none: SecretsApi = { ...keyring(), available: async () => { asked += 1; return false } }
    const vault = createPageVault({ store: createMemoryStore(), secrets: none })
    expect(await vault.put('fk-1', 'x')).toBe(true)
    expect(await vault.persistent()).toBe(false)
    expect(asked).toBe(1)
  })

  it('leaves the files of the node alone, whatever else the store holds', async () => {
    const store = createMemoryStore()
    await store.put('config.yaml', new Uint8Array([1]))
    const vault = createPageVault({ store, secrets: keyring() })
    await vault.ready()
    expect(vault.ids()).toEqual([])
  })
})
